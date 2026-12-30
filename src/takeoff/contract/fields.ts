/**
 * Takeoff fields on the cost book side (phase 0 contract). The cost book owns a field list
 * (`TakeoffTemplate.fields`), projects hold linked copies (`PdfField.templateLink`, as category
 * sets today), and assemblies read and define fields directly (F45 to F56), measures included (F3).
 * Shapes copy `src/pdf/model/field.ts` (a contract imports nothing of `src`); a test holds them
 * equal.
 */

/** An id in a book's takeoff template (`template.ts`). */
export type TakeoffTemplateId = string

/**
 * A reference into a book's takeoff template. It holds across PDFs, where a set's own id differs:
 * applied copies keep the template id (WB40). `name` is the record's name when last read, a label
 * and never matched; an id no longer found is a broken link (as `PdfPricingLinks`).
 */
export interface TakeoffTemplateRef {
  id: TakeoffTemplateId
  name: string
}

/**
 * The prefix of a measure's fixed id (F3), as `MEASURE_FIELD_PREFIX` of `src/pdf/model/field.ts`
 * (a test holds them equal). A measure the fixed ids do not name ("Hole area", an edge length by
 * tag) is `measure:` and its name, folded.
 */
export const TAKEOFF_MEASURE_PREFIX = 'measure:'

/** Repeat's fixed id (F18), as `REPEAT_FIELD_ID`. */
export const TAKEOFF_REPEAT_ID = 'field:repeat'

/**
 * The column of an assembly's row named as a field of the same row, which can differ from it and only
 * the assembly's prices (WB48): the grid's header, and what a tab's layout hides it by.
 */
export const assemblyColumnName = (name: string): string => `${name}, assembly`

/** The measures with a fixed id (`MEASURE_FIELD_IDS`), by the name formulas read them by. */
const TAKEOFF_MEASURE_IDS: Readonly<Record<string, string>> = {
  area: 'measure:area',
  length: 'measure:length',
  perimeter: 'measure:perimeter',
  count: 'measure:count',
  'object area': 'measure:object-area',
  'object length': 'measure:object-length',
  'object perimeter': 'measure:object-perimeter',
  'object count': 'measure:object-count',
  'drawn shape': 'measure:drawn-shape',
  'section width': 'measure:section-width',
  'section length': 'measure:section-length',
  'section diameter': 'measure:section-diameter',
  'long side': 'measure:long-side',
  'short side': 'measure:short-side',
  'section area': 'measure:section-area',
  'section perimeter': 'measure:section-perimeter',
  'solid area': 'measure:solid-area',
  'footprint area': 'measure:footprint-area',
  'footprint perimeter': 'measure:footprint-perimeter',
  'bottom area': 'measure:bottom-area',
  'side area': 'measure:side-area',
}

/** The field id of measure `name` (F3): its fixed id where it has one. */
export function measureFieldIdOf(name: string): string {
  const folded = name.trim().toLowerCase()
  return TAKEOFF_MEASURE_IDS[folded] ?? `${TAKEOFF_MEASURE_PREFIX}${folded.replace(/\s+/g, '-')}`
}

/** The cost book schema the fields step writes (stream I: 19 → 20). */
export const TAKEOFF_FIELDS_COST_BOOK_SCHEMA = 20

/** The cost book schema of Read-only and of formulas in what a choice brings (F23, F24: 20 → 21). */
export const FIELD_FORMULAS_COST_BOOK_SCHEMA = 21

/**
 * The cost book schema of assembly fields (F45 to F56: 21 → 22): an assembly has `fields` and no
 * `dims`, `specs` or Sources.
 */
export const ASSEMBLY_FIELDS_COST_BOOK_SCHEMA = 22

/**
 * F48: the read-only built-in `[Drawn as]`, what a part's condition is drawn as, so a default can say
 * `select([Drawn as], "linear", [Length], [Perimeter])`. A text value of `DRAWN_AS_VALUES`, read per
 * part and blank where there is no condition kind. As `DRAWN_AS_FIELD` of `src/pdf/model/field.ts`.
 */
export const DRAWN_AS_FIELD_ID = 'measure:drawn-as'
export const DRAWN_AS_FIELD_NAME = 'Drawn as'
export const DRAWN_AS_VALUES = ['area', 'linear', 'perimeter', 'count'] as const
export type TakeoffDrawnAs = (typeof DRAWN_AS_VALUES)[number]

/** As `PdfFieldKind`. */
export type TakeoffFieldKind = 'choice' | 'number' | 'length' | 'boolean' | 'rows'

/**
 * As `PdfFieldRow`: a row's values by the book variable's id, with its quantity under Repeat's id.
 */
export interface TakeoffFieldRow {
  id: string
  values: Readonly<Record<TakeoffTemplateId, number | string | boolean>>
}

/** As `PdfFieldValue`: a number (a length in mm), a choice's name, yes/no, several choices, rows. */
export type TakeoffFieldValue =
  | number
  | string
  | boolean
  | readonly string[]
  | readonly TakeoffFieldRow[]

/** Whether `value` is a list of rows with a row in it: an empty list reads as no names either way. */
export const isTakeoffRowsValue = (value: unknown): value is readonly TakeoffFieldRow[] =>
  Array.isArray(value) && value.some((entry) => typeof entry === 'object' && entry !== null)

/** A list a value holds as text: several names, or how many rows (never `[object Object]`). */
export const takeoffListText = (value: readonly unknown[]): string =>
  isTakeoffRowsValue(value)
    ? `${value.length} ${value.length === 1 ? 'row' : 'rows'}`
    : value.join(', ')

/** As `PdfFieldDefault`: a constant or a formula (`src/formula` text). */
export type TakeoffFieldDefault =
  | { kind: 'constant'; value: TakeoffFieldValue }
  | { kind: 'formula'; text: string }

/** As `PdfFieldPlaceValue`: what a choice brings, a value or a formula (F24). */
export type TakeoffFieldBrought = TakeoffFieldValue | { kind: 'formula'; text: string }

/** As `PdfFieldOrigin`: where a part's value came from (F5); `drawing` a measure's. */
export type TakeoffFieldOrigin =
  | 'item'
  | 'hand'
  | 'zone'
  | 'view'
  | 'condition'
  | 'family'
  | 'default'
  | 'drawing'

/** A choice of a book field, as `PdfFieldChoice`, keeping its template id across projects. */
export interface TakeoffTemplateFieldChoice {
  id: TakeoffTemplateId
  name: string
  /** `#rrggbb`. */
  color?: string
  /** U2: template family ids; absent or empty: every family that uses the field. */
  usedBy?: readonly TakeoffTemplateId[]
  /** F7, F24: the field values or formulas it brings, by template field id. */
  brings?: Readonly<Record<TakeoffTemplateId, TakeoffFieldBrought>>
  /** F49: what formulas and lookups compare this choice as; absent: its name. */
  code?: string
  /** F49: `[Field.value]`. */
  value?: number
}

/**
 * A variable of a book's Rows field, as `PdfRowsVariable` (OP21, OP35): it travels with its field, and
 * a project's copy keeps this id in `templateId`. What its choices bring names variables by these ids.
 */
export interface TakeoffTemplateRowsVariable {
  id: TakeoffTemplateId
  name: string
  kind: 'choice' | 'number' | 'length' | 'boolean'
  quantity?: 'length' | 'area' | 'volume' | 'count' | 'number'
  unit?: string
  choices?: readonly TakeoffTemplateFieldChoice[]
  default?: TakeoffFieldDefault
  readOnly?: true
  showInRow?: true
  total?: true
}

/** A field of the book's list (F14), as `PdfField`. A project's copy links back by its id. */
export interface TakeoffTemplateField {
  id: TakeoffTemplateId
  name: string
  kind: TakeoffFieldKind
  /** `number` only: what it measures, as `PdfField.quantity`. */
  quantity?: 'length' | 'area' | 'volume' | 'count' | 'number'
  unit?: string
  choices?: readonly TakeoffTemplateFieldChoice[]
  several?: 'copies' | 'tags'
  /** `holes` stands alone, on a choice field only. */
  appliesTo?: 'objects' | 'edges' | 'both' | 'holes'
  drawingReads?: true
  /** F23: only the defaults count; a project's copy cannot turn it off. */
  readOnly?: true
  /** VF1: `length` only: offered Varies across an object, as `PdfField.canVary`. */
  canVary?: true
  splitRows?: true
  /** U1: template family (or tab) ids; absent or empty: every family. */
  usedBy?: readonly TakeoffTemplateId[]
  default?: TakeoffFieldDefault
  required?: true
  /** `rows` only (OP21). */
  variables?: readonly TakeoffTemplateRowsVariable[]
  /** WE21: a work item; `number` only, its default a formula. */
  workItem?: TakeoffWorkItem
}

/**
 * WE9: what prices a work item, one item or a lookup table of the book. `name`: the item's code, or
 * the table's name, when last read (a label); a record that is gone is a broken link, never refused.
 */
export type TakeoffWorkItemPricedBy =
  | { kind: 'item'; item: TakeoffTemplateRef }
  | { kind: 'table'; table: TakeoffTemplateRef }

/** WE30: where a work item's cost sits: this tab (the default), or the row's Built on host. */
export type TakeoffWorkItemCostUnder = 'tab' | 'builtOn'

/**
 * WE30, saved only for `builtOn`: the choice field a row's host is read from (the company's Built on),
 * and the tab each of its choices puts the cost under, by choice id → `TakeoffElement.id` (a template
 * group id). A row with no value, or a choice not mapped, stays under its own element.
 */
export interface TakeoffWorkItemHost {
  field: TakeoffTemplateId
  hosts: Readonly<Record<TakeoffTemplateId, TakeoffTemplateId>>
}

/** WE21, WE22, WE30: what makes a number field a work item. */
export interface TakeoffWorkItem {
  /** Absent: not priced yet; the estimate shows the line with no item (mockup, "can be left empty"). */
  pricedBy?: TakeoffWorkItemPricedBy
  /** Choice fields (or Levels, `LEVELS_FIELD_ID`) by template id, one line per combination. Absent: one line. */
  splitLinesBy?: readonly TakeoffTemplateId[]
  /** Absent: this tab (the row's family's element). */
  costUnder?: TakeoffWorkItemHost
}

export const workItemCostUnder = (item: TakeoffWorkItem): TakeoffWorkItemCostUnder =>
  item.costUnder ? 'builtOn' : 'tab'

/** The cost book schema of work items (34 → 35). May be renumbered at merge. */
export const WORK_ITEMS_COST_BOOK_SCHEMA = 35

/**
 * A part's value of one field as the workbook and the Estimator read it (stream J's columns, stream
 * I's pricing), with its origin; built by the PDF side from `fieldValuesOfPart`.
 */
export interface TakeoffFieldCell {
  /** The project's field id, or a built-in's fixed id. */
  fieldId: string
  /** The book field it is a copy of; absent: a project's own field or a built-in. */
  templateId?: TakeoffTemplateId
  name: string
  kind: TakeoffFieldKind
  /** Null: "(No value)". */
  value: TakeoffFieldValue | null
  origin: TakeoffFieldOrigin | null
}
