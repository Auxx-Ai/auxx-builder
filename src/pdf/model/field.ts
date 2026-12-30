/**
 * Takeoff fields (PDF schema 75): one model in place of category sets, set properties, condition
 * inputs, multipliers and Formulas. A **field** is defined once in the project's list
 * (`PdfDocumentRecords.fields`), has a kind (choice, number, length, yes/no) and settings, and is
 * given a value by the one order (F5), strongest first: count item, object by hand, zone, view,
 * condition default, family default, field default, none. The drawing's measures are built-in,
 * read-only fields (F3), and Repeat (F18) is one built-in number field.
 *
 * Where values are held: `PdfMeasurementFields.fields` (an object), `PdfCountItemGroup.fields`
 * (count items), `PdfMeasureVertex.fields` (an edge), `PdfZoneFields.zoneFields` (a zone),
 * `PdfMeasurementType.fieldDefaults` and `PdfConditionFamily.fieldDefaults` (defaults, constant or
 * formula). The old model (`zoneSets`, `categories`, `inputFields`, `inputValues`, `formulas`,
 * `edgeTags`, `multiplier`) is gone from a current document: `upgrade-v74.ts` reads it and removes
 * it, and validation refuses it from schema 75 (`OLD_MODEL_KEYS`).
 *
 * A zone's values are `zoneFields`, not `fields`, on purpose: `'fields' in markup` then always
 * means values by hand, never what a zone gives (the trap `categories` set for zones in schema 74).
 */
import {
  COUNTS_AS_FIELD_ID,
  FIXED_INPUT_NAMES,
  isPlacementField,
} from '../../project-records/fixed-fields'
import type { HoleMeasureKind } from '../../project-records/hole-measures'
import type { TakeoffTemplateLink } from '../../takeoff/contract/template'
import type { PdfFillPattern } from './markup'
import type { PdfFormulaQuantity } from './measurement-type'
import type { ChoiceLevel } from '../../persistence/project-levels-field'
import type { PdfCategoryByView } from './zone'

/** The schema the takeoff-fields upgrade writes (stream B, `upgrade-v74.ts`: 74 → 75). */
export const TAKEOFF_FIELDS_PDF_SCHEMA = 75

/**
 * The schema of Read-only and of formulas on zones and in what a choice brings (F23, F24; `upgrade-v75.ts`:
 * 75 → 76).
 */
export const FIELD_FORMULAS_PDF_SCHEMA = 76

/** What a field holds (F1). `boolean` is yes/no, as `PdfConditionInputKind`. */
export const PDF_FIELD_KINDS = ['choice', 'number', 'length', 'boolean', 'rows'] as const
export type PdfFieldKind = (typeof PDF_FIELD_KINDS)[number]

/** What a Rows field's variable holds (OP21): every kind of a field but Rows itself. */
export const PDF_ROWS_VARIABLE_KINDS = ['choice', 'number', 'length', 'boolean'] as const
export type PdfRowsVariableKind = (typeof PDF_ROWS_VARIABLE_KINDS)[number]

/**
 * A value of a field: a number (a length in mm, a Repeat factor), a choice's name, yes/no, or the
 * names of several choices (a field with `several`, F11). Choices are named, as category values are
 * today (`categoryKey` matching: trimmed, case-insensitive).
 */
export type PdfFieldValue = number | string | boolean | string[] | PdfFieldRow[]

/** Values by field id: what an object, a count item group or an edge holds (F5, F10, F17). */
export type PdfFieldValues = Record<string, PdfFieldValue>

/**
 * One row of a Rows field: a part holding values by variable id, with its quantity under
 * `REPEAT_FIELD_ID` (OP23). The id stays for good (OP39). A value in a row is never a list of rows,
 * and results are worked out, never saved.
 */
export interface PdfFieldRow {
  id: string
  values: PdfFieldValues
}

/** Whether `value` is a list of rows (`PdfFieldRow[]`); an empty list says "no rows" (OP33). */
export const isFieldRowsValue = (value: unknown): value is PdfFieldRow[] =>
  Array.isArray(value) && value.every((entry) => typeof entry === 'object' && entry !== null)

/**
 * Whether `value` is a list of choice names, as a field with several values holds it (F11). A list
 * of rows is no such list, so nothing joins it as text; an empty list reads as no names either way.
 */
export const isFieldNames = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((entry) => typeof entry === 'string')

/** A value as a key to compare by: choices trimmed and case-insensitive, several in any order. */
export function fieldValueKey(value: PdfFieldValue | null | undefined): string {
  if (value === null || value === undefined) return '\u0000'
  if (isFieldNames(value))
    return JSON.stringify(value.map((name) => name.trim().toLowerCase()).sort())
  if (typeof value === 'string') return JSON.stringify(value.trim().toLowerCase())
  return JSON.stringify(value)
}

/** A formula over the part's measures and fields, the shape every level saves (F4, F24). */
export interface PdfFieldFormula {
  kind: 'formula'
  text: string
}

/**
 * F24: what a zone gives (`zoneFields`) or a choice brings (`brings`): a value, or a formula run per
 * part (F6). By hand and on a count item there are values only.
 */
export type PdfFieldPlaceValue = PdfFieldValue | PdfFieldFormula

/** Values or formulas by field id: what a zone gives and what a choice brings. */
export type PdfFieldPlaceValues = Record<string, PdfFieldPlaceValue>

/** Whether a zone's or a brought value is a formula (F24). */
export const isFieldFormula = (value: unknown): value is PdfFieldFormula =>
  typeof value === 'object' &&
  value !== null &&
  !Array.isArray(value) &&
  (value as { kind?: unknown }).kind === 'formula'

/**
 * A choice field that allows several values (F11): `copies` makes each value a whole copy of the
 * item (Levels, WB59; multiplies with Repeat, F18); `tags` applies them all at once (edge tags).
 */
export const PDF_FIELD_SEVERAL_MODES = ['copies', 'tags'] as const
export type PdfFieldSeveralMode = (typeof PDF_FIELD_SEVERAL_MODES)[number]

/**
 * What a field applies to (U3; today's `appliesTo` of a set): objects, edges or both; or an area's
 * holes, which stands alone, on a choice field only (HF2).
 */
export type PdfFieldAppliesTo = 'objects' | 'edges' | 'both' | 'holes'

/** Whether a field applies to an area's holes (HF4): neither an object's nor an edge's. */
export const isHoleField = (field: { appliesTo?: PdfFieldAppliesTo }): boolean =>
  field.appliesTo === 'holes'

/** Whether objects hold `field` (U3): anything but a field of edges only or of holes (HF4). */
export const fieldOnObjects = (field: { appliesTo?: PdfFieldAppliesTo }): boolean =>
  field.appliesTo !== 'edges' && field.appliesTo !== 'holes'

/**
 * HF2: why `field` cannot apply to holes: a choice field, or a tags one, and nothing a hole could not
 * hold; null when it can, and for a field that does not.
 */
export function holeFieldRefusal(
  field: Pick<PdfField, 'name' | 'kind' | 'appliesTo'> &
    Partial<Pick<PdfField, 'several' | 'byView' | 'splitRows' | 'drawingReads' | 'choices'>>,
): string | null {
  if (field.appliesTo !== 'holes') return null
  if (field.kind !== 'choice')
    return `${field.name} applies to holes, so it is a choice field. A value per hole that needs arithmetic belongs in Rows.`
  if (field.several === 'copies') return `${field.name} applies to holes, so a value is no copy.`
  if (field.byView) return `${field.name} applies to holes, so no view gives it a value.`
  if (field.splitRows) return `${field.name} applies to holes, so it splits no rows.`
  if (field.drawingReads) return `${field.name} applies to holes, so a hole holds its value.`
  if (field.choices?.some((choice) => choice.brings && Object.keys(choice.brings).length))
    return `${field.name} applies to holes, so its choices bring nothing.`
  return null
}

/**
 * A default (F4): a constant, or a formula over the part's measures and fields (`[Area] * [Depth]`,
 * `[Object Area] > 50 m² ? "Large": "Small"`). A formula reads the formula syntax of
 * `src/formula/condition-formula.ts`; a cycle is refused (stream A, `fieldFormulaRefusal`).
 */
export type PdfFieldDefault = { kind: 'constant'; value: PdfFieldValue } | PdfFieldFormula

/** Defaults by field id, on a condition or a family (F5 levels 5 and 6). */
export type PdfFieldDefaults = Record<string, PdfFieldDefault>

/**
 * A value of a choice field (F7, U2): what today's category value record is. Its name is its
 * identity within the field.
 */
export interface PdfFieldChoice {
  id: string
  /** Not blank; unique within the field (trimmed, case-insensitive). */
  name: string
  /** The swatch, `#rrggbb`; absent: the field's palette in turn (as `PdfCategoryValue.color`). */
  color?: string
  /** Its hatch for Pattern by (`PdfCategoryValue.fillPattern`). */
  fillPattern?: PdfFillPattern
  /**
   * U2: the families (folder ids) this value is offered to; absent or empty: every family that uses
   * the field. A value created from a picker gets none (F16).
   */
  usedBy?: string[]
  /**
   * F7: the field values this choice brings ("High bay" brings Clear height 6 m, "Typical L3–L11"
   * brings Repeat 9), by field id, each a value or a formula (F24). They apply at the level the
   * choice came from; a direct value at the same level wins. Absent: none.
   */
  brings?: PdfFieldPlaceValues
  /** The book template's choice this is, in a field with `templateLink`. */
  templateId?: string
  /** The system Levels field only (PLV18): what the level is; absent: typed in a picker (PLV3). */
  level?: ChoiceLevel
}

/**
 * A local variable of a Rows field: a field's own definition, trimmed to what a row uses, saved
 * inside the Rows field and never in `records.fields`. Its name is unique only within the field, so
 * `W` and `Area` are legal, and a formula in a row reads it before the object (OP22). What a choice
 * brings names variables of the same field, or Repeat for the row's quantity (OP46).
 */
export interface PdfRowsVariable {
  id: string
  /** Not blank; unique within the Rows field (trimmed, case-insensitive), never `Qty` (OP41). */
  name: string
  kind: PdfRowsVariableKind
  /** `number` only, as `PdfField.quantity`. */
  quantity?: PdfFormulaQuantity
  /** `number` only, as `PdfField.unit`. */
  unit?: string
  /** `choice` only. */
  choices?: PdfFieldChoice[]
  /** A constant or a formula run in the row. */
  default?: PdfFieldDefault
  /** F23: the row's own value and what a choice brings are skipped; its default counts. */
  readOnly?: true
  /** OP24: a cell in the row. Absent: reachable by formulas, no cell. */
  showInRow?: true
  /** OP21, OP43: adds up into `[Field · Variable]`, and its cell reads value × Qty. */
  total?: true
  /** The book variable this is, in a field with `templateLink` (OP35). */
  templateId?: string
}

/** A field of the project's list (F1, F2): `PdfDocumentRecords.fields`. */
export interface PdfField {
  id: string
  /** Not blank; unique among the fields (trimmed, case-insensitive), measures included. */
  name: string
  kind: PdfFieldKind
  /** Place in the list (ascending): the Fields dialog's, the workbook's column order (F20). */
  order: number
  /**
   * `number` only: what the number measures, so a formula's mm³ shows as a volume (as
   * `PdfConditionFormula.quantity`). Absent: a plain number. A `length` is always mm.
   */
  quantity?: PdfFormulaQuantity
  /** `number` only: a unit label shown after the value ("kg/m³"); absent: none. */
  unit?: string
  /** `choice` only: the choices in their order, at least one once the field is used. */
  choices?: PdfFieldChoice[]
  /** `choice` only: several values allowed, and how they count (F11). Absent: one value. */
  several?: PdfFieldSeveralMode
  /** Absent: objects. */
  appliesTo?: PdfFieldAppliesTo
  /**
   * F8: the drawing reads it (band Thickness, a count's W × L, Slope; WB57), so zones and views
   * never set it and zone pickers grey it out. Absent: false.
   */
  drawingReads?: true
  /**
   * F23: only the field, family and condition defaults count; count items, by hand, zones, views and
   * what a choice brings are refused and skipped. A project's copy of a book field (`templateLink`)
   * cannot turn it off. Absent: false.
   */
  readOnly?: true
  /**
   * VF1, amended November 4: `length` only. It is offered Varies across an object. The system Thickness
   * always is, flag or no flag (`fieldCanVary`). Reading a saved value never depends on it. Absent:
   * false.
   */
  canVary?: true
  /**
   * F21: a choice field splits workbook rows by its value. Defaults on for fields zones or views set,
   * off for others; number fields never split. Absent: off.
   */
  splitRows?: true
  /**
   * U1: the families (folder ids) that use the field; absent or empty: every family. Stored here
   * only; the family's dialog shows the same list from its side.
   */
  usedBy?: string[]
  /** F5 level 7: the field's own default; absent: none ("(No value)"). */
  default?: PdfFieldDefault
  /** WB77: blank is amber in the workbook (as `PdfConditionInputField.required`). */
  required?: true
  /** `choice` only: values by view, F5 level 4 (today's `PdfZoneSet.byView`). */
  byView?: PdfCategoryByView
  /** The cost book field this is the project's linked copy of. */
  templateLink?: TakeoffTemplateLink
  /** `rows` only (OP21): its local variables, in their order. */
  variables?: PdfRowsVariable[]
  /** WE21: a work item; `number` only, its default a formula (or held back on a linked copy). */
  workItem?: PdfFieldWorkItem
}

/** WE21: a work item on a project's field: the book's, mapped to this document's ids. */
export interface PdfFieldWorkItem {
  /** Records of the cost book `bookId` (the copy's `templateLink.bookId`); `recordId` an item or a `LookupTable`. */
  pricedBy?: { kind: 'item' | 'table'; bookId: string; recordId: string; name: string }
  /** Choice field ids of this document (or `LEVELS_FIELD_ID`). */
  splitLinesBy?: string[]
  /** `field`: this document's choice field id; `hosts`: its choice ids → `TakeoffElement.id`. */
  costUnder?: { field: string; hosts: Record<string, string> }
}

/**
 * Where a part's value of a field came from (F5), strongest first; `drawing` is a measure's (F3).
 * `condition` and `family` are those defaults, `default` the field's own.
 */
export const PDF_FIELD_ORIGINS = [
  'item',
  'hand',
  'zone',
  'view',
  'condition',
  'family',
  'default',
  'drawing',
] as const
export type PdfFieldOrigin = (typeof PDF_FIELD_ORIGINS)[number]

/**
 * A part's value of one field (stream A's resolver): the value, where it came from, and what Reset
 * would show (F5: "every value shows its origin and the value below it").
 */
export interface PdfFieldResolved {
  fieldId: string
  /** PLV19, PLV24: where a level's value came from, as the row says it: "to L3, structural". */
  levelSource?: string
  /** Null: "(No value)". */
  value: PdfFieldValue | null
  origin: PdfFieldOrigin | null
  /** F7: the choice that brought it ("From High bay (zone)"): its field and name. Absent: direct. */
  broughtBy?: { fieldId: string; choice: string }
  /** `zone`: the zone that gave it, for "From zone Podium · Pour 3". */
  zoneId?: string
  /** A formula's text, a default's, a zone's or a brought one's (Reset goes back to a default's, F4). */
  formula?: string
  /** The value one level down, what Reset shows (F5). Absent: none below. */
  below?: { value: PdfFieldValue | null; origin: PdfFieldOrigin | null }
  /** U5: the field does not reach the object's family: no value counts, and none is asked for. */
  notUsed?: true
  /** F4: the formula could not run (a cycle names its fields); `value` is null. */
  error?: string
  /** A Linear's segment holds it (origin `item`, level 1): reads "Segment value". */
  segment?: true
  /**
   * VF9: the field varies across the object, so it reads from the drawing (origin `drawing`), `value`
   * its exact average for the part; blank while not `complete` (VF29, VF4).
   */
  varying?: PdfVaryingState
}

/** Whether a varying field reads a value yet (VF29), or what it still needs (VF4). */
export type PdfVaryingState =
  | 'complete'
  | 'incomplete'
  | 'needs-fold'
  | 'needs-scale'
  | 'below-zero'

/**
 * Which part of an object a value is asked for (F6, F10, F17): the whole object, the piece inside
 * the zones named (`zoneIds`, one per zone that holds it, from `zone-split.ts`), a count's item
 * (by point index) or an edge (`PdfEdgeRef`'s chain and segment).
 */
export interface PdfFieldPart {
  /** The zones the part lies in; absent: the object's middle decides (`markupMiddle`). */
  zoneIds?: readonly string[]
  /** A count's point; its item group's values are F5 level 1. */
  pointIndex?: number
  /** An edge (F10): its values are asked first, then the object's. */
  edge?: { chain: number; segment: number }
  /**
   * A Linear's value set the part lies in, when a record is asked (`fieldSplit` of a Linear whose
   * segments hold values; '' for its own values): read as that piece (`countItemPieceOf`).
   */
  segmentGroupId?: string
  /**
   * One row of a Rows field (OP20): a variable's value is asked of it, by the variable's id (Repeat
   * for its quantity), with the object's part beside it for what the row reads of the object.
   */
  row?: { fieldId: string; rowId: string }
  /**
   * One hole of an area, by `PaperHole.loop`: its index in `loops`, below 0 a seam notch. A holes
   * field reads the hole, then its defaults; any other name, the object.
   */
  hole?: { loop: number }
}

/**
 * The value's source mark (F26, F32), one per value, in this order: `lock` read-only (F23), `hand`
 * by hand or on the item (the blue dot), `place` from a zone or a view (what its choice brings too; a
 * zone's own formula as well, `PdfFieldResolved.origin` says which icon), `formula` worked out by a
 * formula at a default level, `drawing` a measure. None (null): a plain default.
 */
export type PdfFieldSourceMark = 'lock' | 'hand' | 'place' | 'formula' | 'drawing'

/** A selection's mark (F29): the one source its objects share, or how many they have. */
export type PdfFieldMixedMark = PdfFieldSourceMark | null | { count: number }

/** One value of a field's chain (F27): what one level gives. */
export interface PdfFieldChainEntry {
  /** The level, strongest first (no `drawing`: a measure's chain has no levels). */
  origin: Exclude<PdfFieldOrigin, 'drawing'>
  /** Whether this level gives anything; a level that gives nothing has only `origin`. */
  given: boolean
  /** Null: nothing, or a formula without a value or in error. */
  value: PdfFieldValue | null
  /** This is the value the part takes. */
  used: boolean
  /** F7: the choice that brought it; a level may list its direct value and then a brought one. */
  broughtBy?: { fieldId: string; choice: string }
  zoneId?: string
  /** `zoneId`'s label. */
  zoneName?: string
  /** The formula as written. */
  formula?: string
  /** The formula with the numbers it read filled in (`[Area] * [Depth]` → `120 m² * 300 mm`). */
  filled?: string
  /** Why the formula gives no value. */
  error?: string
}

/** One part of a value split by zones (F27): its value and where that came from. */
export interface PdfFieldChainPart {
  part: PdfFieldPart
  /** Its share of the object's quantity, 0 to 1. */
  share: number
  resolved: PdfFieldResolved
  /** `resolved.zoneId`'s label. */
  zoneName?: string
  /** `resolved.formula` with its numbers filled in, for this part. */
  filled?: string
}

/**
 * Every level of a value (F27): `levels` strongest first, one for each of the order's seven (and a
 * second where a level holds both a direct value and a brought one), `parts` when zones split it.
 */
export interface PdfFieldChain {
  fieldId: string
  name: string
  resolved: PdfFieldResolved
  levels: PdfFieldChainEntry[]
  /** Two or more: the value differs by part. Absent: one value, or asked of one part. */
  parts?: PdfFieldChainPart[]
}

// ── Built-in fields ─────────────────────────────────────────────────────────────────────────

/**
 * The measures (F3): read-only fields whose one source is the drawing. `[Area]` is the part's,
 * `[Object Area]` the whole object's (F6). Ids are fixed and never in `records.fields`.
 */
export const MEASURE_FIELD_IDS = {
  area: 'measure:area',
  length: 'measure:length',
  perimeter: 'measure:perimeter',
  count: 'measure:count',
  objectArea: 'measure:object-area',
  objectLength: 'measure:object-length',
  objectPerimeter: 'measure:object-perimeter',
  objectCount: 'measure:object-count',
  // A count's size (one column's, whatever the markup's count): what its condition is drawn at.
  drawnShape: 'measure:drawn-shape',
  sectionWidth: 'measure:section-width',
  sectionLength: 'measure:section-length',
  sectionDiameter: 'measure:section-diameter',
  longSide: 'measure:long-side',
  shortSide: 'measure:short-side',
  sectionArea: 'measure:section-area',
  sectionPerimeter: 'measure:section-perimeter',
  // takeoff-sloped-and-volumes.md, VF3 and VF12: what volumes sit on, and the plain and true areas.
  solidArea: 'measure:solid-area',
  footprintArea: 'measure:footprint-area',
  footprintPerimeter: 'measure:footprint-perimeter',
  bottomArea: 'measure:bottom-area',
  sideArea: 'measure:side-area',
} as const
export type PdfMeasureFieldKey = keyof typeof MEASURE_FIELD_IDS
export type PdfMeasureFieldId = (typeof MEASURE_FIELD_IDS)[PdfMeasureFieldKey]

/** The names formulas read the measures by (`[Area]`, `[Object Area]`). */
export const MEASURE_FIELD_NAMES: Readonly<Record<PdfMeasureFieldKey, string>> = {
  area: 'Area',
  length: 'Length',
  perimeter: 'Perimeter',
  count: 'Count',
  objectArea: 'Object Area',
  objectLength: 'Object Length',
  objectPerimeter: 'Object Perimeter',
  objectCount: 'Object Count',
  drawnShape: 'Drawn shape',
  sectionWidth: 'Section width',
  sectionLength: 'Section length',
  sectionDiameter: 'Section diameter',
  longSide: 'Long side',
  shortSide: 'Short side',
  sectionArea: 'Section area',
  sectionPerimeter: 'Section perimeter',
  solidArea: 'Solid area',
  footprintArea: 'Footprint area',
  footprintPerimeter: 'Footprint perimeter',
  bottomArea: 'Bottom area',
  sideArea: 'Side area',
}

/** What a measure holds, for its definition's `quantity`; Drawn shape is text, so has none. */
const MEASURE_QUANTITY: Readonly<Record<PdfMeasureFieldKey, PdfFormulaQuantity | null>> = {
  area: 'area',
  length: 'length',
  perimeter: 'length',
  count: 'count',
  objectArea: 'area',
  objectLength: 'length',
  objectPerimeter: 'length',
  objectCount: 'count',
  drawnShape: null,
  sectionWidth: 'length',
  sectionLength: 'length',
  sectionDiameter: 'length',
  longSide: 'length',
  shortSide: 'length',
  sectionArea: 'area',
  sectionPerimeter: 'length',
  solidArea: 'area',
  footprintArea: 'area',
  footprintPerimeter: 'length',
  bottomArea: 'area',
  sideArea: 'area',
}

/** The values of Drawn shape, as `PdfCountShape` reads to a person. */
export const DRAWN_SHAPE_NAMES = ['Symbol', 'Round', 'Rectangular'] as const

const MEASURE_KEYS = Object.keys(MEASURE_FIELD_IDS) as PdfMeasureFieldKey[]

/** The measure key of `fieldId`; undefined for an edge length by tag or any other field. */
export const measureKeyOfFieldId = (fieldId: string): PdfMeasureFieldKey | undefined =>
  MEASURE_KEYS.find((key) => MEASURE_FIELD_IDS[key] === fieldId)

/** A measure's built-in definition (F3): read-only and never in `records.fields`. */
export function measureFieldDefinition(key: PdfMeasureFieldKey): PdfField {
  const quantity = MEASURE_QUANTITY[key]
  return {
    id: MEASURE_FIELD_IDS[key],
    name: MEASURE_FIELD_NAMES[key],
    kind: quantity ? 'number' : 'choice',
    order: 1_000_000 + MEASURE_KEYS.indexOf(key),
    ...(quantity
      ? { quantity }
      : { choices: DRAWN_SHAPE_NAMES.map((name) => ({ id: name.toLowerCase(), name })) }),
  }
}

/**
 * The measures each takeoff kind has (F3), the one list: no Area on a count or a Linear, and only a
 * count counts or has a size. A Symbol count has its size's measures too, reading blank.
 */
export const MEASURE_KEYS_OF_KIND: Readonly<
  Record<
    'measure-area' | 'measure-perimeter' | 'measure-polylength' | 'measure-count',
    readonly PdfMeasureFieldKey[]
  >
> = {
  'measure-area': [
    'area',
    'perimeter',
    'objectArea',
    'objectPerimeter',
    'solidArea',
    'footprintArea',
    'footprintPerimeter',
    'bottomArea',
    'sideArea',
  ],
  'measure-perimeter': [
    'perimeter',
    'length',
    'area',
    'objectPerimeter',
    'objectLength',
    'objectArea',
  ],
  'measure-polylength': ['length', 'objectLength', 'solidArea'],
  'measure-count': [
    'count',
    'objectCount',
    'drawnShape',
    'sectionWidth',
    'sectionLength',
    'sectionDiameter',
    'longSide',
    'shortSide',
    'sectionArea',
    'sectionPerimeter',
    'solidArea',
    'footprintArea',
    'footprintPerimeter',
  ],
}

/**
 * The names saved fields may never hold: validation refuses them. A count's size measures came later,
 * so a document may already hold a field of such a name; it stays valid and wins over the measure
 * (`fieldNamed`), and only a new field is refused the name (`checkFieldName`).
 */
export const PROTECTED_MEASURE_FIELD_NAMES: readonly string[] = [
  MEASURE_FIELD_NAMES.area,
  MEASURE_FIELD_NAMES.length,
  MEASURE_FIELD_NAMES.perimeter,
  MEASURE_FIELD_NAMES.count,
  MEASURE_FIELD_NAMES.objectArea,
  MEASURE_FIELD_NAMES.objectLength,
  MEASURE_FIELD_NAMES.objectPerimeter,
  MEASURE_FIELD_NAMES.objectCount,
]

/** The prefix of every measure id, edge lengths by tag included. */
export const MEASURE_FIELD_PREFIX = 'measure:'

/**
 * The measure "edge length by tag" (F3, F10): the length of the part's edges holding choice
 * `choiceId` of tags field `fieldId`. Stays a measure.
 */
export const edgeLengthFieldId = (fieldId: string, choiceId: string): string =>
  `${MEASURE_FIELD_PREFIX}edge-length:${fieldId}:${choiceId}`

/**
 * The measure of the holes holding choice `choiceId` of holes field `fieldId` (HF10;
 * `edgeLengthFieldId`'s pattern). Stays a measure.
 */
export const holeMeasureFieldId = (
  kind: HoleMeasureKind,
  fieldId: string,
  choiceId: string,
): string => `${MEASURE_FIELD_PREFIX}hole-${kind}:${fieldId}:${choiceId}`

/** The measure of the holes with no value in any holes field (HF10). */
export const untaggedHoleMeasureFieldId = (kind: HoleMeasureKind): string =>
  `${MEASURE_FIELD_PREFIX}hole-untagged-${kind}`

/** What a `holeMeasureFieldId` or `untaggedHoleMeasureFieldId` names; null for any other id. */
export function holeMeasureOfFieldId(
  id: string,
): { kind: HoleMeasureKind; fieldId: string; choiceId: string } | { kind: HoleMeasureKind } | null {
  const untagged = new RegExp(`^${MEASURE_FIELD_PREFIX}hole-untagged-(count|area|perimeter)$`).exec(
    id,
  )
  if (untagged) return { kind: untagged[1] as HoleMeasureKind }
  const match = new RegExp(`^${MEASURE_FIELD_PREFIX}hole-(count|area|perimeter):(.+)$`).exec(id)
  if (!match) return null
  // Field ids are the document's (no colon); the choice id is what follows the first colon.
  const at = match[2].indexOf(':')
  return at < 0
    ? null
    : {
        kind: match[1] as HoleMeasureKind,
        fieldId: match[2].slice(0, at),
        choiceId: match[2].slice(at + 1),
      }
}

/** The measure `[<field> min]` or `[<field> max]` (VF12): a varying field's least or greatest. */
export const varyingRangeFieldId = (fieldId: string, end: 'min' | 'max'): string =>
  `${MEASURE_FIELD_PREFIX}varying-${end}:${fieldId}`

/** The field and end of a `varyingRangeFieldId`; null for any other id. */
export function varyingRangeOfFieldId(id: string): { fieldId: string; end: 'min' | 'max' } | null {
  for (const end of ['min', 'max'] as const) {
    const prefix = varyingRangeFieldId('', end)
    if (id.startsWith(prefix)) return { fieldId: id.slice(prefix.length), end }
  }
  return null
}

/**
 * The measure `[Side area]` by tag (VF21; `edgeLengthFieldId`'s pattern): the depth along the part's
 * edges holding choice `choiceId` of tags field `fieldId`.
 */
export const sideAreaTagFieldId = (fieldId: string, choiceId: string): string =>
  `${MEASURE_FIELD_PREFIX}side-area:${fieldId}:${choiceId}`

/** Whether `fieldId` is a measure (read-only, origin `drawing`). */
export const isMeasureFieldId = (fieldId: string): boolean =>
  fieldId.startsWith(MEASURE_FIELD_PREFIX)

/**
 * F48: `[Drawn as]`, what a part's condition is drawn as: `area`, `linear`, `perimeter` or `count`.
 * A read-only built-in a default reads (`select([Drawn as], "linear", [Length], [Perimeter])`). Never
 * in `records.fields`; the formula scope gives it per part (`DRAWN_AS_FIELD_NAME`).
 */
export const DRAWN_AS_FIELD_ID = 'measure:drawn-as'
export const DRAWN_AS_FIELD_NAME = 'Drawn as'
export const DRAWN_AS_FIELD: Readonly<PdfField> = Object.freeze({
  id: DRAWN_AS_FIELD_ID,
  name: DRAWN_AS_FIELD_NAME,
  kind: 'choice',
  readOnly: true,
  drawingReads: true,
  choices: ['area', 'linear', 'perimeter', 'count'].map((name) => ({
    id: `${DRAWN_AS_FIELD_ID}:${name}`,
    name,
  })),
} as PdfField)

/**
 * The Repeat field (F18): ×N on every quantity of a part (Summary, Markups List, takeoff, pricing),
 * by the one order like any field. Replaces the per-set multiplier; multiplies with Levels copies
 * (F11). Never in `records.fields`: `REPEAT_FIELD` is its definition. Stream G reads it
 * (`repeatFactorOf`).
 */
export const REPEAT_FIELD_ID = 'field:repeat'

/** The Repeat field's definition: a number, default 1, applying to objects. */
export const REPEAT_FIELD: Readonly<PdfField> = Object.freeze({
  id: REPEAT_FIELD_ID,
  name: 'Repeat',
  kind: 'number',
  order: -1,
  default: Object.freeze({ kind: 'constant', value: 1 }) as PdfFieldDefault,
})

/** F23: why a value of read-only field `name` is refused. */
export const fieldReadOnlyMessage = (name: string): string =>
  `${name} is read-only: its value comes from its defaults.`

/** F23: why a project cannot turn Read-only off on a field from the cost book. */
export const fieldReadOnlyBookMessage = (name: string): string =>
  `${name} comes from the cost book, so it is made editable there.`

/**
 * F3, F25: why `field` takes no formula at any level (for greying the ƒ button); null when it can.
 * Measures have one source, Repeat takes values only for now, and a formula never moves geometry.
 */
export function fieldFormulaBlock(
  field: Pick<PdfField, 'id' | 'name' | 'drawingReads' | 'templateLink'> &
    Partial<Pick<PdfField, 'kind'>>,
): string | null {
  if (isMeasureFieldId(field.id))
    return `${field.name} comes from the drawing, so it takes no formula.`
  // OP20: rows are values; what reads them is a formula.
  if (field.kind === 'rows') return `${field.name} holds rows, so it takes no formula.`
  if (field.id === REPEAT_FIELD_ID) return 'Repeat takes values only.'
  // VF17: `[Area]` depends on it, so a formula reading a measure would be a loop.
  if (field.id === COUNTS_AS_FIELD_ID) return 'Counts as takes values only.'
  // TP1: it says where a solid sits, one of three words.
  if (isPlacementField(field)) return `${FIXED_INPUT_NAMES.placement} takes values only.`
  if (field.drawingReads)
    return 'Drawing reads it is on, so this field takes no formula: a formula could move the geometry.'
  return null
}

/** Whether `fieldId` is built in (a measure or Repeat), so never edited in the Fields dialog. */
export const isBuiltInFieldId = (fieldId: string): boolean =>
  fieldId === REPEAT_FIELD_ID || isMeasureFieldId(fieldId)

/**
 * The contexts that narrow what a picker shows (U3; stream H, `fieldsInContext`): the families of
 * the selection, its drawing kinds, and objects against edges. Sheet, view and "under a zone" do
 * not narrow. `zone` is the zone picker (every object field but those the drawing reads, F8, F12).
 */
export interface PdfFieldContext {
  /** Folder ids of the selection's families; empty: no family (every field). */
  familyIds: readonly string[]
  /** The selection's takeoff kinds (`measure-area`, …): no `[Area]` on a count, no W × L on a line. */
  kinds: readonly string[]
  /** What the picker edits. */
  target: 'objects' | 'edges' | 'zone' | 'holes'
  /** Include the measures (the formula editor, the Source picker); absent: false. */
  measures?: boolean
}

/** Each frozen list's fields by id, the first of an id, as `find` reads them. */
const fieldsById = new WeakMap<readonly PdfField[], ReadonlyMap<string, PdfField>>()

/**
 * The field of `id` in `fields`, as `find` reads it. Asked several times per part of each object,
 * so a committed (frozen) list is indexed once; an edit makes a new list.
 */
export function listedFieldOf(
  fields: readonly PdfField[] | undefined,
  id: string,
): PdfField | undefined {
  if (!fields) return undefined
  if (!Object.isFrozen(fields)) return fields.find((field) => field.id === id)
  let byId = fieldsById.get(fields)
  if (!byId) {
    const index = new Map<string, PdfField>()
    for (const field of fields) if (!index.has(field.id)) index.set(field.id, field)
    fieldsById.set(fields, (byId = index))
  }
  return byId.get(id)
}
