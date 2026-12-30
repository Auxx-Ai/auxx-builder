/**
 * Quantities for the estimate (`ES-Q`): what an estimate's takeoff passes read from the PDF app and
 * the design, lent by each side (the PDF adapter `src/pdf/agent/quantity-source.ts`, the design
 * adapter `src/agent/design/quantity-source.ts`), since neither `src/estimator` nor this module may
 * import either app, and neither app imports the Estimator. It answers the three questions of the
 * plan:
 *
 * - the quantities of condition C of a PDF, narrowed by zones, pages or layers (`condition`);
 * - the parts of markups M with their zones and the zones' property values (`markupParts`);
 * - the rows of record kind K of design D, with their quantities (`modelRows`; `ES-6`: walls,
 *   slabs, columns, openings, beams and joists, `AGENT_MODEL_RECORD_KINDS`: footings and the
 *   foundation kinds `mat`, `slab-on-grade`, `rat-slab`, `grade-beam`);
 * - the elements of a Set's drawings (`elements`, `ES-8`): schedule rows (a footing or column
 *   schedule) with their tags on the plans, as the drawing index reads them, each with its measures
 *   (count, sizes, area, perimeter, volume of one element).
 *
 * Structural types only, kept small (as IM-7's sheet port): values are what each app keeps, never
 * converted here. A takeoff value is in millimetres to the power of its quantity
 * (`AgentTakeoffValue.quantity`: mm, mm², mm³; a count has none), as `TAKEOFF_QUANTITY_UNITS` of
 * `src/units/estimating.ts` reads it (`takeoffValueInUnit` converts to an estimating unit); a model
 * value names its own unit. A source may lend some questions only: a missing one is refused with
 * `NO_QUANTITY_SOURCE`.
 */
import { agentContextPort } from './context'
import { FRAMING_RECORD_KIND, parseFramingRecordKind } from './framing-record-kind'
import type { AgentHostBase } from './types'

/**
 * The quantities a PDF condition gives: `TakeoffQuantityKind` of `src/units/estimating.ts`, written
 * out here because this module imports nothing of `src/units` (a test keeps the two equal).
 */
export type AgentTakeoffQuantityKind = 'length' | 'area' | 'wall-area' | 'volume' | 'count'

/** A zone by identity: its zone set and the zone markup (as a pass's `zonePart` names it). */
export interface AgentZoneRef {
  setId: string
  zoneId: string
}

/**
 * A zone narrowing (`condition`'s `narrow.zones`): the zone by identity and, since estimate schema
 * 14, its value's name, read when the zone markup is gone (the value's other zones).
 */
export interface AgentZoneNarrowing extends AgentZoneRef {
  name?: string
}

/**
 * The takeoff scope an answer read: a request's `documentId` is the **takeoff scope id**, a PDF's
 * id or a project's. A project answer's `revisionId` is the revision token `projectRevisionToken`
 * writes (the setup revision, then each sheet read with its record revision); this is the token's
 * parts, which Accept writes into the estimate's `SourceRevision`. Absent: a single PDF.
 */
export interface AgentScopeRevision {
  /** The project setup revision the answer read. */
  setupRevision: number
  /**
   * The register sheets the answer read, by id, each with its records' revision and the page id of
   * the sheet's current revision then (`pageId`, the drawing revision priced; not part of the
   * token); sorted by id.
   */
  sheets: { sheetId: string; revision: string; pageId?: string }[]
}

/**
 * A project answer whose query did not cover every sheet (`QueryCoverage.complete` false): the
 * totals are those of the loaded sheets only, never to be shown as the whole.
 */
export interface AgentPartialCoverage {
  /** Sheets with records, those read, and those even the index does not cover yet. */
  sheets: number
  loaded: number
  uncovered: number
  /** Sheets the answer covers: loaded or indexed. */
  covered: number
  message: string
}

/** The token of a project answer (`AgentScopeRevision`): `setup:<n>;<sheetId>@<revision>,…`. */
export const projectRevisionToken = (scope: AgentScopeRevision): string =>
  `setup:${scope.setupRevision};${scope.sheets.map((sheet) => `${sheet.sheetId}@${sheet.revision}`).join(',')}`

/** One quantity column of a condition (its Quantity 1, 2 or 3) with its value. */
export interface AgentTakeoffValue {
  /** The condition's quantity number, 1 to 3. */
  number: number
  label: string
  quantity: AgentTakeoffQuantityKind
  /** Neat value: mm, mm², mm³ or a count; null when no object has one (no scale). */
  value: number | null
  /** With each object's waste; null with `value`. */
  withWaste: number | null
  /** As the app writes it ("1,204.5 SF"); '' for none. */
  text: string
}

/**
 * One named measure of a takeoff object, a part or a condition's total (`ES-3`: "every measure of a
 * takeoff available to assembly variables"): the object's quantities whatever the condition's
 * Quantity 1–3 show (`Length`, `Area`, `Perimeter`, `Volume`, `Count`, `Wall area`, `Plan area`,
 * `Enclosed area`, `Footprint area`, `Footprint perimeter`, `Contact area`, `Segments`; an area's
 * holes: `Hole count`, `Hole area`, `Hole perimeter` and each by a holes field's value (`Hole area
 * · <field>: <value>`, `Untagged hole area`); a sized count's attached faces: `Wall deduction`), an
 * area's, perimeter's or Linear's edges (`Edge length`, `Untagged edge length` and one `Edge length
 * · <set>: <value>` per edge tag), the sizes that stay editable after drawing (`Thickness`,
 * `Height`, `Width`: the condition's or the object's own), a sized count's one footprint (`Section
 * area`, `Section perimeter`: one element's, not summed over its points), `First level count` (a
 * count on its first level only, once; WB45), and on a zone part each zone's number and length
 * properties by their names (`Clear height`). `quantity` says how `value` reads: mm, mm², mm³
 * (`length`, `area` and `wall-area`, `volume`), a count, or a plain `number` (a zone's number
 * property). Names are the binding's words (a pass source's `map`, a saved link's), matched without
 * regard to case.
 */
export interface AgentTakeoffMeasure {
  name: string
  /** `mass`: a design member's weight in kg, shown in lb or kg. */
  quantity: AgentTakeoffQuantityKind | 'mass' | 'number'
  /** Neat (no waste); null when the object has none (no scale). */
  value: number | null
  /**
   * A category place's property (a zone part's Clear height). Only a field that says so reads it: a
   * Row input of the same name reads its input (WB27).
   */
  place?: true
  /**
   * `Outer`, `Hole` and `Total perimeter`, new with the one list. Read only when an assembly's
   * field or a saved map names it: a saved measure, input or place of that name stays first, so
   * nothing a bid read moves (`findMeasure`).
   */
  pick?: true
  /** A work item's: a plain `number`'s unit label ("ea"), which the Summary shows. */
  unit?: string
}

/** The perimeters a field picks (WB48), never read by a variable's own name (`pick`). */
export const AGENT_PICK_MEASURES = [
  'Outer perimeter',
  'Hole perimeter',
  'Hole count',
  'Hole area',
  'Total perimeter',
] as const

/** The measure names every takeoff object can give, in the order pickers list them. */
export const AGENT_TAKEOFF_MEASURES = [
  'Length',
  'Area',
  'Perimeter',
  'Volume',
  'Count',
  'Wall area',
  'Plan area',
  'Enclosed area',
  'Footprint area',
  'Footprint perimeter',
  'Contact area',
  'Segments',
  'Wall deduction',
  'Edge length',
  'Untagged edge length',
  'Thickness',
  'Height',
  'Width',
  'Section area',
  'Section perimeter',
  'Section width',
  'Section length',
  'Section diameter',
  'Long side',
  'Short side',
  'First level count',
] as const

/**
 * A count on its first level only, once, as a first level's edge tag is (WB45, WB53): a column's
 * template, drawn once on several levels. With one level or none it is the count.
 */
export const FIRST_LEVEL_COUNT = 'First level count'

/**
 * The id behind a pricing's record code.
 *
 * @deprecated never filled since WE-5; WE-6 removes it with its readers.
 */
export interface AgentPricingLinks {
  /** The assembly's or item's id in the book. */
  record?: string
}

/**
 * SQ8: the pricing of a PDF condition (`PdfMeasurementType.pricing`, carried by condition templates):
 * the cost book by id and the assembly (or item) by code, resolved when a template is applied or an
 * estimate binds the condition. F52: only what prices it; what it reads is the assembly's fields.
 *
 * @deprecated never filled since WE-5; WE-6 removes it with its readers. A condition's work-item lines
 * are classed by `AgentTakeoffConditionInfo.classRecord`.
 */
export interface AgentConditionPricing {
  bookId: string
  /** The assembly's code in the book; absent with `itemCode`. */
  assemblyCode?: string
  /** An item's code in the book (a condition priced by one item); absent with `assemblyCode`. */
  itemCode?: string
  /**
   * Lines by: the choice fields that split the condition into one line per combination of their
   * values; absent or empty: one line.
   */
  linesBy?: string[]
  /** The id behind the code; absent on a pricing not resolved against its book yet. */
  links?: AgentPricingLinks
}

/**
 * WE30, WE8: the cost book record a condition's work-item lines are classed as (`PdfClassRecord`,
 * the nearest family's `classRecord`): the book by id, the record by code (exactly one of
 * `assemblyCode` and `itemCode`) and, once resolved, by id. Not a pricing: it prices nothing, reads
 * no field and splits no line.
 */
export interface AgentClassRecord {
  bookId: string
  assemblyCode?: string
  itemCode?: string
  /** The record's id in `bookId`; absent: read by code. */
  recordId?: string
}

/**
 * Where a part's value in a category set comes from: assigned by hand on the markup, the zone it
 * lies in, the view it is drawn in (a set by view, as Level), or its condition's default.
 */
export type AgentCategoryOrigin = 'hand' | 'zone' | 'view' | 'default'

/** A part's value in one category set. */
export interface AgentPartCategory {
  setId: string
  setName: string
  /** The value's name; null: "(No value)". */
  value: string | null
  /** Where it came from; null with `value`. */
  origin: AgentCategoryOrigin | null
  /**
   * The part was not split by this set and lies in more than one of its values: `value` is the one
   * of the largest share (split by the set to price each).
   */
  mixed?: true
  /** The set does not apply to this object's family (TK28): `value` is null and none is asked for. */
  notUsed?: true
}

/**
 * A part's place in one category set: what a field may read of it, since the port has no book and
 * cannot see a field. A place never reaches an input here: the Estimator reads it for a variable
 * whose Category property says so. A value of a set that a markup lies across (`mixed`) says
 * nothing: the calculation splits by the set instead (WB41).
 */
export interface AgentPartPlace {
  setId: string
  setName: string
  /** The set's id in its book's template (WB40); absent: a project's own set. */
  templateId?: string
  /** The value's name; null: "(No value)". */
  value: string | null
  /** The value's id in its book's template; absent: a project's own value. */
  valueTemplateId?: string
  origin: AgentCategoryOrigin | null
  /** It lies in several values of the set: `value` is only the largest share. */
  mixed?: true
  /** Property values by property name (a zone's own over its value's). */
  properties: Readonly<Record<string, number | string>>
  /** Each property's kind by name (`length`: mm). */
  propertyKinds?: Readonly<Record<string, string>>
  /** Template property id → property name. */
  propertyIds?: Readonly<Record<string, string>>
}

/** A value of a category set, as `conditions` lists it. */
export interface AgentCategoryValue {
  name: string
  /** The value's id in its book's template (WB40). */
  templateId?: string
  /** Its swatch, `#rrggbb`. */
  color: string
  /** Its property values by property name (a zone of the value may hold its own). */
  properties: Record<string, number | string>
}

/** What a condition's input field holds: a number, a real length (mm), a choice, yes/no. */
export type AgentInputKind = 'number' | 'length' | 'choice' | 'boolean'

/** A value of an input field: a number (a length in mm), a choice, or yes/no. */
export type AgentInputValue = number | string | boolean

/** An input field of a condition: "Mix" (a choice), "Rebar density". */
export interface AgentConditionInputField {
  id: string
  name: string
  kind: AgentInputKind
  /** `choice` only. */
  choices?: string[]
  /** The value of an object without its own; absent: none. */
  default?: AgentInputValue
  /** WB77: blank is not a value, so the row needs attention and an assembly default stays out. */
  required?: boolean
}

/**
 * Where an input's value comes from, strongest first: `item` the items of a count that hold their
 * own values, `markup` the object's own, `zone` or `category` a place a field allows
 * (`value-order.ts`; never from the port, which sees no field), `default` the condition's, `family`
 * its family's, `assembly` the variable's default.
 */
export type AgentPartInputOrigin =
  | 'item'
  | 'markup'
  | 'zone'
  | 'category'
  | 'default'
  | 'family'
  | 'assembly'

/** A part's value of one input field of its condition. */
export interface AgentPartInput {
  fieldId: string
  name: string
  kind: AgentInputKind
  /** Null: neither the markup nor the field's default gives one. */
  value: AgentInputValue | null
  /** Where it comes from, by the one order (`value-order.ts`); null with `value`. */
  origin: AgentPartInputOrigin | null
}

/**
 * A part's value of one takeoff field (phase 0 contract), the port's copy of `TakeoffFieldCell`
 * (`src/takeoff/contract/fields.ts`), which this module may not import. Stream G fills it from
 * `fieldValuesOfPart`.
 */
export interface AgentPartField {
  /** The project's field id, or a built-in's fixed id (`measure:area`, `field:repeat`). */
  fieldId: string
  /** The book field it is a linked copy of; absent: a project's own field or a built-in. */
  templateId?: string
  name: string
  /**
   * `rows`: a Rows field (OP20), whose `value` is null and `rowCount` says how many rows it takes;
   * its totals are the part's `measures`, by `Field · Variable`.
   */
  kind: AgentInputKind | 'rows'
  /** `rows` only: how many rows the part's object takes. */
  rowCount?: number
  /** A number field's: what it measures (`PdfField.quantity`), so it converts; absent: plain. */
  quantity?: 'length' | 'area' | 'volume' | 'count' | 'number'
  /** Null: "(No value)". Several choices are `string[]`; a length in mm. */
  value: AgentInputValue | readonly string[] | null
  /** As `PdfFieldOrigin`; null with `value`. */
  origin: 'item' | 'hand' | 'zone' | 'view' | 'condition' | 'family' | 'default' | 'drawing' | null
  /** F7: the choice that brought it, by field name and choice. */
  broughtBy?: { field: string; choice: string }
  /** F5: the value one level down, what Reset shows; absent: none below. */
  below?: { value: AgentInputValue | readonly string[] | null; origin: AgentPartField['origin'] }
  /** `zone` origin: the zone's label ("Podium · Pour 3"). */
  zone?: string
  /** A default by formula: the formula's text (F4). */
  formula?: string
  /**
   * F6: the part's pieces across zones that give the field different values, each with its share
   * of the part (0 to 1) and the zone's label; absent: one value over the whole part.
   */
  parts?: readonly AgentPartFieldPart[]
  /** U5: the field does not reach the part's family: its value counts for nothing. */
  notUsed?: true
  /** F4: the formula could not run (a cycle names its fields); `value` is null. */
  error?: string
}

/** A piece of a part with its own value of one field (`AgentPartField.parts`, F6). */
export interface AgentPartFieldPart {
  value: AgentInputValue | readonly string[] | null
  origin: AgentPartField['origin']
  /** Its share of the part's quantity, 0 to 1. */
  share?: number
  /** The zone that gave it, as a person reads it ("Office"); absent: none. */
  zone?: string
}

/**
 * A field of a scope's list (`PdfField`) as much as the workbook reads: its columns, their order,
 * and what splits rows.
 */
export interface AgentTakeoffField {
  id: string
  name: string
  kind: AgentInputKind | 'rows'
  /** `rows` only (OP21): its variables, whose totals read as `Field · Variable`. */
  variables?: readonly AgentTakeoffRowsVariable[]
  /** The list's order (ascending): the columns' order (F20). */
  order: number
  /** The book field it is a linked copy of (`PdfField.templateLink.templateId`). */
  templateId?: string
  /** `number` only: a unit label shown after the value. */
  unit?: string
  /** `number` only: what it measures, so a volume reads in a volume's unit. */
  quantity?: 'length' | 'area' | 'volume' | 'count' | 'number'
  /** Its default's formula, whose kind a plain number field reads as (PO32). */
  defaultFormula?: string
  /** `choice` only, in order; each with its own Used by (U2: folder ids). */
  /** `id`: the document's choice id, what a work item's Cost under hosts name (WE30). */
  choices?: readonly { id?: string; name: string; usedBy?: readonly string[] }[]
  several?: 'copies' | 'tags'
  appliesTo?: 'objects' | 'edges' | 'both' | 'holes'
  /** F8: the drawing reads it; zones and views never set it. */
  drawingReads?: true
  /** F21: rows split by its value. */
  splitRows?: true
  /** U1: the families (folder ids) that use it; absent or empty: every family. */
  usedBy?: readonly string[]
  /** WB77: blank reads Needs attention. */
  required?: true
  /** F23: only its defaults count, so no row, zone or item sets it. */
  readOnly?: true
  /** WE21: a work item: what prices it, splits its lines and holds its cost (`PdfField.workItem`). */
  workItem?: AgentTakeoffWorkItem
}

/**
 * WE21: a work item on a project's field, as `PdfFieldWorkItem` (this module imports no PDF model):
 * the book's records by id, this document's field and choice ids, hosts as `TakeoffElement.id`s.
 */
export interface AgentTakeoffWorkItem {
  readonly pricedBy?: {
    readonly kind: 'item' | 'table'
    readonly bookId: string
    readonly recordId: string
    readonly name: string
    /** WE7: an item's name (its description), where the reader found the book (`withPricedByNames`). */
    readonly label?: string
    /** WE7: a table's axes by name ("Mix", "Shape × Height"), where the reader found the book. */
    readonly by?: string
  }
  readonly splitLinesBy?: readonly string[]
  readonly costUnder?: {
    readonly field: string
    readonly hosts: Readonly<Record<string, string>>
    /** WE30: the field's choice ids by name (`elementFields` fills it for the reader). */
    readonly choiceIds?: Readonly<Record<string, string>>
  }
}

/** A Rows field's variable (OP21) as much as a total's formula and a column read. */
export interface AgentTakeoffRowsVariable {
  id: string
  name: string
  kind: 'number' | 'length' | 'choice' | 'boolean'
  /** OP21: adds up into `Field · Variable`. */
  total?: true
  quantity?: 'length' | 'area' | 'volume' | 'count' | 'number'
  unit?: string
  defaultFormula?: string
  choices?: readonly { name: string }[]
}

/** One level of a value, as `fieldChain` gives it. */
export interface AgentFieldChainLevel {
  /** As `AgentPartField.origin`; a measure has no levels, so never `drawing`. */
  origin: 'item' | 'hand' | 'zone' | 'view' | 'condition' | 'family' | 'default'
  /** Whether this level gives anything. */
  given: boolean
  value: AgentInputValue | readonly string[] | null
  /** The value the part takes. */
  used: boolean
  /** F7: the choice that brought it, by field name and choice. */
  broughtBy?: { field: string; choice: string }
  /** `zone` level: the zone's label ("Podium · Pour 3"). */
  zone?: string
  /** The formula as written. */
  formula?: string
  /** `formula` with the numbers it read filled in. */
  filled?: string
  /** Why the formula gives no value. */
  error?: string
}

/** One part of a value that differs by zone (F27). */
export interface AgentFieldChainPart {
  value: AgentInputValue | readonly string[] | null
  /** Its share of the object's quantity, 0 to 1. */
  share?: number
  zone?: string
}

/** What `fieldChain` is asked: one value of one object, as one row of the workbook holds it. */
export interface AgentFieldChainRequest {
  /** A PDF's id, or a project's (the takeoff scope id). */
  documentId: string
  markupId: string
  fieldId: string
  /** The row's zones (`AgentMarkupPart.zones`); none: the whole markup. */
  zones: readonly { setId: string; zoneId: string }[]
}

/** Every level of a value, strongest first (F27). */
export interface AgentFieldChain {
  levels: readonly AgentFieldChainLevel[]
  /** Two or more: the value differs by part. */
  parts?: readonly AgentFieldChainPart[]
}

/**
 * F18: the Repeat factor a part's quantities and measures already carry (1 when absent), so a
 * reader that wants a quantity as drawn divides by it (a factor of 0 gives nothing as drawn).
 */
export const agentPartRepeat = (part: { repeat?: number }): number => part.repeat ?? 1

/** What `conditions` is asked: the takeoff conditions of a PDF. */
export interface AgentTakeoffConditionsRequest {
  documentId?: string
  /**
   * Also list each zone set's zones with their outlines (`AgentZoneOutline`); absent: none, so the
   * answer stays small for agents and bindings.
   */
  withZones?: boolean
}

/**
 * A zone (zone markup) of a zone set with its outline on its page, for the design's Color by zone
 * set: page mm in the unrotated page's frame (as markups are saved: a sheet link's transform maps
 * them to design mm after mm → PDF points), bulged edges flattened.
 */
export interface AgentZoneOutline {
  id: string
  /** Its value's name ("High bay"). */
  name: string
  /** `#rrggbb`, the zone's own colour. */
  color: string
  pageId: string
  /** Outline, then holes (even-odd); each a ring of page mm points. */
  loops: { x: number; y: number }[][]
}

/** One takeoff condition of a PDF, as a binding needs it. */
export interface AgentTakeoffConditionInfo {
  id: string
  name: string
  /** `WB-Z-rows`: of `markupIds`, the pieces beyond one each of its linked items. */
  seamExtra?: number
  /** The condition's kind (`area`, `linear`, `count`, `perimeter`). */
  kind: string
  /**
   * Its swatch, the line colour its objects draw in (`#rrggbb`: Color by Condition reads it live);
   * absent from older sources.
   */
  color?: string
  /** Its folders, outermost first ("Concrete", "Decks"); empty at the top. */
  folders: string[]
  /** The folder it sits in, one of `AgentTakeoffConditions.folders`; absent: the top. */
  folderId?: string
  /** Every PDF's seeded Default of its kind, which nobody made. */
  seeded?: true
  /**
   * The condition family the estimate groups it under: the folder's id and its path name ("Decks ›
   * PT"). WE23 (from `WE-5d`): its nearest family folder (`conditionFamilyFolder`,
   * `isFamilyFolder`), priced or not; before, the nearest giving a pricing, else the nearest giving
   * anything. Absent: no folder of its chain is a family.
   */
  family?: { id: string; name: string }
  /** The family fields it sets itself (`familyOverrides`); absent: none. */
  familyOverrides?: string[]
  /**
   * TK28: the category sets limited to other families. Its objects have none of them, so a workbook
   * cell of one is shut. Absent: every set applies.
   */
  setsNotUsed?: string[]
  /**
   * The outermost family above it, whose workbook tab it reads on: "Decks" for a condition in
   * "Decks › Extras", where `family` stays the nearest for the estimate's grouping. WE23 (from
   * `WE-5d`): the outermost family folder (`topFamilyFolder`). Absent: in no family (Unsorted).
   */
  topFamily?: { id: string; name: string }
  /**
   * An extra. WE23 (from `WE-5d`): in a family marked Extras at its own folder or above
   * (`PdfConditionFamily.extra`), or belonging to another condition (`isExtraCondition`).
   */
  extra?: true
  /**
   * WE30: what its work-item lines are classed as, its nearest family's class record
   * (`conditionClassRecord`). A hosted row is classed as its host condition's. Absent: none.
   */
  classRecord?: AgentClassRecord
  /**
   * The condition it belongs to, on whose line its parts read (`host-pass.ts`). It gets no line of
   * its own, priced or not. One object may name another (`AgentMarkupPart`).
   */
  hostConditionId?: string
  /** Its input fields, so their defaults, are a family's. */
  inputsFromFamily?: true
  /**
   * WB69: the family's inputs it gives a value of its own, by field id. `overFamily`: the family has
   * a value too, so this one is an override, with the dot and Reset to family.
   */
  ownInputValues?: { id: string; overFamily: boolean }[]
  /** WB77: the sizes it leaves blank. A row's own value fills one with a `fieldId`. */
  blankSizes?: AgentBlankSize[]
  /** WB80: what its name reads for those sizes, nothing counted until confirmed. */
  nameSizes?: AgentNameSizes
  /** @deprecated never filled since WE-5; WE-6 removes it with its readers. */
  pricing?: AgentConditionPricing
  /** The value its objects take per category set (zone set id → value name) when none is set by hand or */
  categoryDefaults?: Record<string, string>
  /** The inputs each of its objects holds, with their defaults; absent: none. */
  inputFields?: AgentConditionInputField[]
  /** Inputs the upgrade made from a fixed field (`AgentMarkupPart.quietInputs`). */
  quietInputFields?: AgentConditionInputField[]
  /** The condition's formulas, which a field can read by name. */
  formulas?: { name: string; formula: string; quantity?: string }[]
  /**
   * takeoff-fields.md F5 levels 5 and 6: the constant defaults its objects take, by project field
   * id, the condition's own over its family's, and which gave each. A hand row, which has no
   * geometry, reads them under its own values. Formula defaults are left out. Absent: none.
   */
  fieldDefaults?: Record<
    string,
    { value: AgentInputValue | readonly string[]; origin: 'condition' | 'family' }
  >
  /** The takeoff guide entries it links; absent: none. */
  guideEntryIds?: string[]
  /** Its takeoff objects. */
  markupIds: string[]
}

/** A size a condition leaves blank (WB77); no `fieldId`: a footprint, which only the condition has. */
export interface AgentBlankSize {
  name: string
  fieldId?: string
}

/** What a condition's name reads for its blank sizes (WB80). */
export interface AgentNameSizes {
  /** As the name writes it. */
  text: string
  /** Each size it would fill, in mm. */
  sizes: { name: string; mm: number }[]
}

/**
 * A folder of the Conditions panel, which is a family: the workbook finds a project's copy of a
 * template's group or family by its link, and a family that gives something, with no conditions
 * yet, still has a tab (WB39).
 */
export interface AgentTakeoffFolderInfo {
  id: string
  name: string
  parentId: string | null
  /**
   * It gives its conditions values (`familyGivesValues`). An applied group gives none. WE23 (from
   * `WE-5d`): it is a family (`isFamilyFolder`), an empty one included, so it has a tab.
   */
  family?: true
  /** Where it came from in a book's template; absent: the project's own. */
  templateLink?: { bookId: string; templateId: string }
  /** takeoff-fields.md F20: the field columns it hides (`PdfTakeoffFolder.hiddenFields`), by id. */
  hiddenFields?: string[]
}

/** A PDF's conditions and zone sets. */
export interface AgentTakeoffConditions {
  documentId: string
  revisionId: string
  name: string
  /** A project scope's revision parts (absent: a single PDF). */
  scopeRevision?: AgentScopeRevision
  /** The conditions' markups are the loaded sheets' only; absent: every sheet. */
  partial?: AgentPartialCoverage
  conditions: AgentTakeoffConditionInfo[]
  /** Its folders; absent with none, and from older sources. */
  folders?: AgentTakeoffFolderInfo[]
  /**
   * takeoff-fields.md F1, F20, F21: its field list (`records.fields`), so the workbook has its
   * columns and knows what splits rows; absent from older sources (no fields).
   */
  fields?: AgentTakeoffField[]
  /**
   * Zone sets (category sets) a binding may split by, with their properties (name and kind) and
   * their values; `values` absent from older sources.
   */
  zoneSets: {
    id: string
    name: string
    /** The set's id in its book's template (WB40); absent: a project's own set. */
    templateId?: string
    /** The Levels set, of which a markup may hold several values. */
    severalValues?: true
    properties: { name: string; kind: string; templateId?: string }[]
    values?: AgentCategoryValue[]
    /** Its zones with their outlines, when asked (`withZones`). */
    zones?: AgentZoneOutline[]
  }[]
}

/** What `condition` is asked. */
export interface AgentConditionQuantityRequest {
  /** The PDF (library id, or cloud id); the open PDF when absent and one is open. */
  documentId?: string
  /** The condition (measurement type) id. */
  conditionId: string
  narrow?: {
    /** Only the parts inside these zones (several sets clip together). */
    zones?: readonly AgentZoneNarrowing[]
    pages?: readonly string[]
    /** Register sheets (a project scope), each read at its current revision's page. */
    sheetIds?: readonly string[]
    layers?: readonly string[]
  }
}

/** A condition's totals, as the Summary shows them. */
export interface AgentConditionQuantities {
  /** The formulas a condition adds, summed; apart from `measures`, as on a part. */
  formulas?: AgentTakeoffMeasure[]
  documentId: string
  /** The PDF's revision the values were read from (a pass's `accepted.sourceRevision`, E5). */
  revisionId: string
  conditionId: string
  name: string
  /** The condition's kind (`area`, `linear`, `count`, …). */
  kind: string
  objectCount: number
  /** Objects on pages without a scale (their lengths and areas add nothing). */
  uncalibrated: number
  markupIds: string[]
  quantities: AgentTakeoffValue[]
  /** Every measure of the objects summed (sizes as the condition's own); absent from older sources. */
  measures?: AgentTakeoffMeasure[]
  /**
   * WE36: the work items (fields with Priced by) summed as the workbook's rows read them, a hosted
   * object's worked out on its host's tab, so they add up to the sum over rows an estimate line
   * gets. Apart from `measures`, which the old path reads; absent: none.
   */
  workItems?: AgentTakeoffMeasure[]
  /**
   * Allowance rows: Assumed checklist items whose allowance names this condition, evaluated live on
   * the takeoff. Their values are already in `measures` (an `Allowance` measure, and added to the
   * measure of the same quantity); absent without any.
   */
  allowances?: { itemId: string; title: string; quantity: number; unit?: string }[]
  /** A project scope's revision parts (absent: a single PDF). */
  scopeRevision?: AgentScopeRevision
  /** The totals cover the loaded sheets only; absent: every sheet. */
  partial?: AgentPartialCoverage
  /** Counted markups whose alignment onto their sheet's revision failed. */
  unconfirmedMarkupIds?: string[]
}

/** What `categoryTotals` is asked: a takeoff's objects summed per condition and set value. */
export interface AgentCategoryTotalsRequest {
  documentId?: string
  /** The category set (zone set id). */
  setId: string
}

/** One condition's objects in one value of the set. */
export interface AgentCategoryTotal {
  conditionId: string
  /** The value's name; null: "(No value)". */
  value: string | null
  /** Objects or parts in it. */
  objectCount: number
  measures: AgentTakeoffMeasure[]
  /** WE36: its work items as `AgentConditionQuantities.workItems`; absent: none. */
  workItems?: AgentTakeoffMeasure[]
}

/**
 * The takeoff by condition and category: one `query.group`, so no row list is read and an object
 * across two values counts in each by its share.
 */
export interface AgentCategoryTotals {
  documentId: string
  revisionId: string
  setId: string
  rows: AgentCategoryTotal[]
  /** The totals cover the loaded sheets only; absent: every sheet. */
  partial?: AgentPartialCoverage
}

/** A filter of a takeoff total's read, with the ids a badge holds (`src/project-records/total-formula.ts`). */
export interface AgentTotalFilter {
  kind: 'family' | 'tab' | 'field'
  name: string
  fieldId?: string
  values: readonly { name: string | null; id?: string }[]
}

/** What `takeoffTotals` is asked: reads of a measure or field across the takeoff, narrowed. */
export interface AgentTakeoffTotalsRequest {
  documentId?: string
  reads: readonly {
    key: string
    /** The measure or field, as written. */
    measure: string
    /** The field a badge holds for it. */
    fieldId?: string
    filters: readonly AgentTotalFilter[]
  }[]
}

/**
 * The takeoff's totals: one `query.group` per read, so no row list is read. `value` null: no object
 * gives one. `read` says whether a drawn measure answered or a field added up (PO36).
 */
export interface AgentTakeoffTotals {
  documentId: string
  revisionId: string
  reads: readonly {
    key: string
    value: number | null
    read: 'measure' | 'field' | null
    objectCount: number
    /** A filter's field no list here holds. */
    missing?: string
  }[]
  /** The totals cover the loaded sheets only; absent: every sheet. */
  partial?: AgentPartialCoverage
}

/** What `markupParts` is asked. */
export interface AgentMarkupPartsRequest {
  documentId?: string
  markupIds: readonly string[]
  /** Split each markup by the zones of these sets (clipped together); absent: whole markups. */
  zoneSetIds?: readonly string[]
  /**
   * takeoff-fields.md F6, F21: split each markup by its value of these choice fields (the fields
   * whose "Split rows by this" is on, as the workbook asks), after `zoneSetIds`. A copies field
   * (F11, Levels) always splits: a part per value, each a whole copy. Absent: none.
   */
  fieldIds?: readonly string[]
}

/** One part of a takeoff markup: the whole markup, or its piece inside one zone of each set. */
export interface AgentMarkupPart {
  /**
   * WB77: the kind of its condition, where that condition's family requires its sizes. A size such
   * a part leaves blank reads 0, never the assembly's default.
   */
  sizesRequired?: string
  /**
   * The condition's formulas with a value, by name. Kept apart from `measures`, so no variable
   * reads one by its name: only a field reading the formula does.
   */
  formulas?: AgentTakeoffMeasure[]
  /** `WB-Z-rows`: the Deduct and Waste its formulas read, which are no measures. */
  formulaSizes?: { deductMm?: number; wastePercent?: number }
  /**
   * `WB-Z-rows`: a linked item across a seam, read as one part: `markupId` is its first piece, and
   * the quantities are all of theirs. Absent: an ordinary markup.
   */
  seamPieces?: { markupId: string; zones: { setId: string; zoneId: string }[] }[]
  /**
   * Inputs the upgrade made from a fixed field (`unlinked`), for the workbook's columns. Kept apart
   * from `inputs`, so a bid reads nothing new.
   */
  quietInputs?: AgentPartInput[]
  /**
   * A part of a count whose items hold their own values, or that items were split off: when the
   * count last changed, so a correction older than that may stand on a row whose items have left it
   * (`itemCorrectionReads`). Absent: any other part.
   */
  itemsChangedAt?: string
  /**
   * A part of a Linear: when it last changed. A fold leaves no trace on the Linear, so what reads a
   * row that went looks here; `itemsChangedAt` stays absent on a Linear with no segment values,
   * whose corrections move nothing by themselves.
   */
  linearChangedAt?: string
  markupId: string
  conditionId: string
  pageId: string
  /**
   * The markup as lists show it: its page's label and its place in its condition; absent from older
   * sources.
   */
  label?: string
  /**
   * The value of each set the part was split by, with its property values by property name (a
   * zone's own over the value's); `zoneId` '' when the value is not a zone's (by hand, by default,
   * or none). `origin`: where the value came from; absent from older sources.
   */
  zones: (AgentZoneRef & {
    name: string | null
    values: Record<string, number | string>
    origin?: AgentCategoryOrigin | null
  })[]
  /**
   * The part's value in every category set of the PDF, with its origin; absent from older sources.
   */
  categories?: AgentPartCategory[]
  /**
   * The part's place in every category set, with the property values a field may read; absent from
   * older sources, which then give a Category property nothing.
   */
  places?: AgentPartPlace[]
  /**
   * The part's value of each input field of its condition, with its origin; absent from older
   * sources and for conditions without inputs. Number, length and yes/no inputs (yes 1, no 0) are
   * in `measures` too, by the field's name.
   */
  inputs?: AgentPartInput[]
  /**
   * takeoff-fields.md F5, F13 (phase 0 contract; stream G fills it, I and J read it): the part's
   * value of every field that reaches its family, measures and Repeat included, with its origin.
   * Replaces `categories`, `places`, `inputs`, `formulas` and the property values of `zones`. Absent
   * from older sources.
   */
  fields?: AgentPartField[]
  /**
   * F18 (phase 0 contract; stream G): the part's Repeat factor, already applied to `quantities` and
   * `measures`; absent: 1.
   */
  repeat?: number
  quantities: AgentTakeoffValue[]
  /**
   * Every measure of the part, with what its choices bring (marked `place`) and its number, length
   * and yes/no inputs; absent from older sources.
   */
  measures?: AgentTakeoffMeasure[]
  /** The condition this part belongs to, its object's choice first; absent if deleted. */
  hostConditionId?: string
  /** That condition's own sizes and input defaults, which this part reads on its line. */
  hostMeasures?: AgentTakeoffMeasure[]
  /**
   * WE36: the book's work items worked out on this part as one of its host's rows: no length of its
   * own, what its own condition fills (Openings), else the host's sizes and inputs. By the work
   * item's name, null blank. The workbook's row reads them over `formulas`; absent: not hosted, or
   * no work item.
   */
  hostedWorkItems?: AgentTakeoffMeasure[]
  /** The register sheet of its page (a project scope). */
  sheetId?: string
  /**
   * The design record the markup names (a model takeoff markup's Model record column), for Color by
   * in the design's views; absent: none.
   */
  modelRecord?: { designId: string; recordId: string }
  /** Its alignment onto its sheet's current revision failed; still returned. */
  unconfirmed?: true
}

/** Parts of markups, with the markups asked that are not takeoff objects. */
export interface AgentMarkupParts {
  documentId: string
  revisionId: string
  parts: AgentMarkupPart[]
  /** Asked ids that are not takeoff markups of the PDF. */
  missing: string[]
  /** A project scope's revision parts (absent: a single PDF). */
  scopeRevision?: AgentScopeRevision
  /** Markups of sheets not loaded may be listed as missing; absent: every sheet. */
  partial?: AgentPartialCoverage
}

/**
 * One row as the workbook shows it, whose formula fields `rowFormulas` works out (workbook-to-
 * estimate.md): a measured row with the project's corrections in, or a project hand row.
 */
export interface AgentRowFormulasAsk {
  /** The row's condition. */
  conditionId: string
  /** The markup it is a part of: its own values and sizes are read. Absent: a hand row. */
  markupId?: string
  /**
   * WE36: the row's work items as one of this host condition's rows (`hostedWorkItems`), with
   * `cells` (the part's `fields`); absent: its condition's formula fields.
   */
  hostConditionId?: string
  cells?: readonly AgentPartField[]
  /** The row's measures by name, read before any field or the drawing; null: blank. */
  measures: readonly { name: string; value: number | null }[]
  /** Values by field id over the markup's own (a hand row's typed values); null: "(No value)". */
  fields?: Readonly<Record<string, AgentInputValue | readonly string[] | null>>
}

/** What `rowFormulas` is asked: rows of one PDF or project scope. */
export interface AgentRowFormulasRequest {
  documentId: string
  rows: readonly AgentRowFormulasAsk[]
}

/**
 * Each ask's formula fields by name (a hosted ask's work items), in the order asked: worked out by
 * the one function every row's formulas go through. Null: no value (a required size left blank).
 */
export interface AgentRowFormulas {
  rows: readonly { formulas: readonly AgentTakeoffMeasure[] }[]
}

/**
 * The record kinds a design gives rows of (`ES-6`): columns (with their heights), slabs (drawn
 * floors), walls, openings (doors, windows and garage doors), beams and joists (framing members as
 * the Joists schedule lays them out), each read with the schedules' own functions; and lifts
 * (`ES-9`: each with its SKU, its Hardware kit, Extension and longer strut channels, and the kit's
 * parts, as the Lift and Mounting materials schedules count them).
 *
 * Foundations: `footing` (spread footings and pile caps) and four filtered kinds, each the rows of
 * its base kind narrowed to one foundation kind, so a saved binding (whose record kind is free
 * text) reads only them: `mat`, `slab-on-grade` and `rat-slab` (slabs of a foundation floor type of
 * that kind) and `grade-beam` (beams of a foundation type). Their rows carry the asked kind as
 * `kind`; every foundation row also carries `usage` and `foundationKind`.
 *
 * Stairs and railings (schema 112, stairs README Q1), read with the Stairs and Railings schedules'
 * own functions (`stairQuantities`, `railingQuantities`): `stair` (one row per stair: risers,
 * treads, run width, actual riser height, tread depth, height), `stair-landing` (one per landing:
 * area, volume), `stair-support` (one per support of a run: length, with `profile`), `railing` (one
 * per railing: path length, rail length and baluster, post and bracket counts), `railing-rail` (one
 * per rail of a railing: length, with `profile`) and `railing-copy` (one per railing, family type
 * and role: its count, `typeId` the family type, so a binding narrowed to a baluster type counts
 * those balusters).
 *
 * Earthwork (schema 128), read with the Toposolids and Pads schedules' own function
 * (`toposolidQuantities`): `toposolid` (one row per toposolid: plan and surface area, pad area,
 * cut, fill, net, topsoil strip area and volume) and, in takeoff terms, one row per pad of
 * `excavation` (its cut as `volume`), `backfill` (its fill as `volume`) and `topsoil-strip` (the
 * area its pad and slopes strip and that area times the type's top layer as `volume`), each typed
 * by its toposolid's type.
 */
export const AGENT_MODEL_RECORD_KINDS = [
  'wall',
  'slab',
  'column',
  'opening',
  'beam',
  'joist',
  'lift',
  'footing',
  'mat',
  'slab-on-grade',
  'rat-slab',
  'grade-beam',
  'stair',
  'stair-landing',
  'stair-support',
  'railing',
  'railing-rail',
  'railing-copy',
  'toposolid',
  'excavation',
  'backfill',
  'topsoil-strip',
  // Curtain walls: each panel and each mullion piece of the layout.
  'curtain-panel',
  'curtain-mullion',
  // Parts: one row per scheduled part; filtered kinds `part?…` narrow it by original category,
  // layer and material (`src/agent/core/part-record-kind.ts`).
  'part',
  // Structural rebar: one row per rebar set, its modeled weight; the filtered kinds `rebar?host=…`
  // narrow it by host category (`./rebar-record-kind.ts`).
  'rebar',
] as const
export type AgentModelRecordKind = (typeof AGENT_MODEL_RECORD_KINDS)[number]

/** The kind of record a filtered kind narrows (`mat` → `slab`, `grade-beam` → `beam`). */
export const AGENT_MODEL_BASE_KINDS: Readonly<Partial<Record<AgentModelRecordKind, string>>> = {
  mat: 'slab',
  'slab-on-grade': 'slab',
  'rat-slab': 'slab',
  'grade-beam': 'beam',
}

/** The record kind rows of `kind` are drawn as (a filtered kind's base kind; else itself). */
export const modelBaseKind = (kind: string): string =>
  (AGENT_MODEL_BASE_KINDS as Record<string, string>)[kind] ??
  (parseFramingRecordKind(kind) ? FRAMING_RECORD_KIND : kind)

/** What `modelRows` is asked: the rows of one kind of record of a design. */
export interface AgentModelRowsRequest {
  /** The design; the open design when absent and one is open. */
  designId?: string
  /** One of `AGENT_MODEL_RECORD_KINDS` (others are refused). */
  recordKind: string
  /** Level id or name. */
  level?: string
  typeId?: string
}

/** One record of the design as a row of numbers (with its unit) and words. */
export interface AgentModelRow {
  id: string
  kind: string
  name: string
  mark?: string
  typeId?: string
  typeName?: string
  levelId?: string
  levelName?: string
  /** Quantities by name (`height`, `area`, `volume`, `length`, …), each in `units[name]`. */
  values: Record<string, number | null>
  units: Record<string, string>
  /**
   * `ES-9`, lifts: the product's SKU, its catalog part number or else its catalog variant id
   * (absent for a type not copied from the catalog), which a cost book's item codes name.
   */
  sku?: string
  /** `ES-9`, lifts with the Hardware kit: the parts the kit adds, per lift. */
  parts?: AgentModelRowPart[]
  /** `foundation` on a structural foundation's row (a foundation floor, beam or footing). */
  usage?: string
  /**
   * Its foundation kind: `mat`, `slab-on-grade`, `rat-slab`, `grade-beam`, `spread-footing` or
   * `pile-cap`.
   */
  foundationKind?: string
  /**
   * Schema 112: the profile's name on a `stair-support` or `railing-rail` row, as the schedules
   * write it, so a pass can split lengths by profile.
   */
  profile?: string
  /** A framing member's role (`FramingRoleKey`: `rafter`, `ridge`, `hip`, …). */
  role?: string
  /**
   * Schema 117 (HD23), openings: the kind (`door`, `window`, `garage-door`), the hosted family's
   * name, its operation (`swing-single`, `overhead`, `fixed`, …) and a swinging door's hand
   * (`left`, `right`, `left-reverse`, `right-reverse`; absent while its swing is not set).
   */
  openingKind?: string
  family?: string
  operation?: string
  hand?: string
  /**
   * Parts, on a `part` row: the source record it is cut from, its original category, and its layer
   * and material as the Parts schedule names them.
   */
  part?: { sourceId: string; category: string; layer?: string; material?: string }
  /**
   * Structural rebar, on a `rebar` row: the set's host, its host category and its bar size
   * (`RebarRowWords`).
   */
  rebar?: { hostId: string; hostCategory: string; barSize: string }
}

/** One part a record adds (a lift's Hardware kit part), with its installed quantity. */
export interface AgentModelRowPart {
  id: string
  name: string
  partNumber?: string
  quantity: number
}

/** A design's rows of one kind. */
export interface AgentModelRows {
  designId: string
  /** The design's name; absent from older sources. */
  name?: string
  revisionId: string
  recordKind: string
  rows: AgentModelRow[]
}

/** What `elements` is asked: drawing-index elements of a Set (`ES-8`). */
export interface AgentDrawingElementsRequest {
  /** The Set (the project); absent: the Set of the open document. */
  setId?: string
  /** Element kind (`footing`, `column`, `beam`, `door`, …); absent: every kind. */
  kind?: string
  /** Only these marks (case, spaces and dashes aside); absent: every mark. */
  marks?: readonly string[]
}

/**
 * One element of the drawings: a schedule row's mark with its tags on the plans. `measures` are of
 * one element (sizes in mm, Area in mm², Volume in mm³) and its `Count` (tags found on the plans,
 * else the schedule's quantity), so a pass reads them as a takeoff markup's (`AgentTakeoffMeasure`).
 */
export interface AgentDrawingElement {
  kind: string
  mark: string
  /** `candidate`: read from the drawing; `agent`/`confirmed`: an element finding (Q4). */
  status: 'candidate' | 'agent' | 'confirmed'
  /** The schedule row it comes from, when one lists it. */
  schedule: {
    documentId: string
    pageId: string
    title: string | null
    /** The row's index in the table and its texts by header. */
    row?: number
    values?: Record<string, string>
    /** A column schedule's segments (level ranges with their sizes). */
    segments?: { fromLevel: string; toLevel: string; size: string }[]
  } | null
  /** Tags of the mark on the set's pages. */
  occurrenceCount: number
  /** The schedule's quantity column, when it has one. */
  quantity?: number
  measures: AgentTakeoffMeasure[]
}

/** A Set's drawing elements and the revisions of the PDFs read. */
export interface AgentDrawingElements {
  setId: string
  /** PDF id → the revision its index was read from. */
  revisions: Record<string, string>
  elements: AgentDrawingElement[]
  /** PDFs of the Set whose index is not current (`analyze_document` reads them). */
  notIndexed: { documentId: string; name: string; state: string }[]
}

type Answer<T> = Promise<T | { refusal: string }>

/** What the PDF and design sides lend the estimate. Each question is optional. */
/**
 * A takeoff edit not made yet, as a scope would read it: `mutate` is the command a takeoff scope (a
 * PDF's id, or a project's) will run, on a copy. The core reads nothing of it, so its documents
 * stay `unknown` here.
 */
export interface AgentTakeoffChange {
  scopeId: string
  mutate(candidate: unknown, base: unknown): void
}

/** The takeoff questions over a change that is not made, answered as if it were. */
export type AgentTakeoffScenario = Required<
  Pick<AgentQuantitySource, 'condition' | 'conditions' | 'markupParts'>
>

export interface AgentQuantitySource {
  /**
   * The same reads with `changes` made, nothing written, through the reads a bid uses, so a $
   * effect is what the change will do. An edit that cannot run in a scope answers its refusal.
   */
  takeoffScenario?(
    host: AgentHostBase | null,
    request: { changes: readonly AgentTakeoffChange[] },
  ): Answer<AgentTakeoffScenario>
  condition?(
    host: AgentHostBase | null,
    request: AgentConditionQuantityRequest,
  ): Answer<AgentConditionQuantities>
  /** The workbook's Summary. */
  categoryTotals?(
    host: AgentHostBase | null,
    request: AgentCategoryTotalsRequest,
  ): Answer<AgentCategoryTotals>
  /** A project's takeoff totals, one `query.group` per read. */
  takeoffTotals?(
    host: AgentHostBase | null,
    request: AgentTakeoffTotalsRequest,
  ): Answer<AgentTakeoffTotals>
  markupParts?(
    host: AgentHostBase | null,
    request: AgentMarkupPartsRequest,
  ): Answer<AgentMarkupParts>
  /**
   * WE3, WE10: a condition's formula fields on rows as the workbook shows them (corrected measures,
   * a hand row's typed values), worked out on the PDF side's one evaluator.
   */
  rowFormulas?(
    host: AgentHostBase | null,
    request: AgentRowFormulasRequest,
  ): Answer<AgentRowFormulas>
  modelRows?(host: AgentHostBase | null, request: AgentModelRowsRequest): Answer<AgentModelRows>
  conditions?(
    host: AgentHostBase | null,
    request: AgentTakeoffConditionsRequest,
  ): Answer<AgentTakeoffConditions>
  elements?(
    host: AgentHostBase | null,
    request: AgentDrawingElementsRequest,
  ): Answer<AgentDrawingElements>
  /**
   * A project's hand rows and corrections as saved (`rows`: its `takeoffRows`, null for none), for
   * a reading with no record lent to it: a runner in the Worker, where a page-wide lender would
   * reach across organizations. A project that cannot be read answers its refusal.
   */
  takeoffRows?(
    host: AgentHostBase | null,
    request: { projectId: string },
  ): Answer<{ rows: unknown }>
  /** F27: every level of one value, read when its cell is selected, so no read pays for it. */
  fieldChain?(host: AgentHostBase | null, request: AgentFieldChainRequest): Answer<AgentFieldChain>
}

/** Refusal when no source answers the question (the target has no PDF app, no design source). */
export const NO_QUANTITY_SOURCE =
  'Reading quantities from drawings and models is not available here.'

const sources: AgentQuantitySource[] = []

/**
 * Lends `source` (the PDF side and the design side lend one each); returns the unregistration. The
 * latest source that answers a question answers it.
 */
export function registerAgentQuantitySource(source: AgentQuantitySource): () => void {
  sources.push(source)
  return () => {
    const at = sources.lastIndexOf(source)
    if (at >= 0) sources.splice(at, 1)
  }
}

/**
 * The source that answers `key`: the running call's registry's (a headless document's port, H3)
 * when it lends one, else the latest registered source that answers it.
 */
const answering = <K extends keyof AgentQuantitySource>(key: K, host?: object | null) => {
  const lent = agentContextPort<AgentQuantitySource>('quantities', host)
  if (lent !== undefined) return lent?.[key] ? lent : undefined
  return [...sources].reverse().find((source) => source[key])
}

/**
 * The registered sources as one: each question goes to the latest source that answers it, else is
 * refused with `NO_QUANTITY_SOURCE`. `caller`: the host of the tool asking, so that the call of an
 * `explicitContext` registry finds its own port whatever host each question names (the live sources
 * ask with none).
 */
export function agentQuantitySource(caller?: object | null): Required<AgentQuantitySource> {
  const refused = Promise.resolve({ refusal: NO_QUANTITY_SOURCE })
  const on = (host: object | null) => caller ?? host
  return {
    condition: (host, request) =>
      answering('condition', on(host))?.condition?.(host, request) ?? refused,
    categoryTotals: (host, request) =>
      answering('categoryTotals', on(host))?.categoryTotals?.(host, request) ?? refused,
    takeoffTotals: (host, request) =>
      answering('takeoffTotals', on(host))?.takeoffTotals?.(host, request) ?? refused,
    markupParts: (host, request) =>
      answering('markupParts', on(host))?.markupParts?.(host, request) ?? refused,
    rowFormulas: (host, request) =>
      answering('rowFormulas', on(host))?.rowFormulas?.(host, request) ?? refused,
    modelRows: (host, request) =>
      answering('modelRows', on(host))?.modelRows?.(host, request) ?? refused,
    conditions: (host, request) =>
      answering('conditions', on(host))?.conditions?.(host, request) ?? refused,
    elements: (host, request) =>
      answering('elements', on(host))?.elements?.(host, request) ?? refused,
    takeoffScenario: (host, request) =>
      answering('takeoffScenario', on(host))?.takeoffScenario?.(host, request) ?? refused,
    takeoffRows: (host, request) =>
      answering('takeoffRows', on(host))?.takeoffRows?.(host, request) ?? refused,
    fieldChain: (host, request) =>
      answering('fieldChain', on(host))?.fieldChain?.(host, request) ?? refused,
  }
}

/**
 * The registered sources as one, whatever the running call's registry lends: for a runner that
 * lends its documents the app's sources through a port of its own (HL-6's `scopedQuantities`),
 * which `agentQuantitySource` inside its call would find again.
 */
export function registeredAgentQuantitySource(): Required<AgentQuantitySource> {
  const refused = Promise.resolve({ refusal: NO_QUANTITY_SOURCE })
  const registered = <K extends keyof AgentQuantitySource>(key: K) =>
    [...sources].reverse().find((source) => source[key])
  return {
    condition: (host, request) => registered('condition')?.condition?.(host, request) ?? refused,
    categoryTotals: (host, request) =>
      registered('categoryTotals')?.categoryTotals?.(host, request) ?? refused,
    takeoffTotals: (host, request) =>
      registered('takeoffTotals')?.takeoffTotals?.(host, request) ?? refused,
    markupParts: (host, request) =>
      registered('markupParts')?.markupParts?.(host, request) ?? refused,
    rowFormulas: (host, request) =>
      registered('rowFormulas')?.rowFormulas?.(host, request) ?? refused,
    modelRows: (host, request) => registered('modelRows')?.modelRows?.(host, request) ?? refused,
    conditions: (host, request) => registered('conditions')?.conditions?.(host, request) ?? refused,
    elements: (host, request) => registered('elements')?.elements?.(host, request) ?? refused,
    takeoffScenario: (host, request) =>
      registered('takeoffScenario')?.takeoffScenario?.(host, request) ?? refused,
    takeoffRows: (host, request) =>
      registered('takeoffRows')?.takeoffRows?.(host, request) ?? refused,
    fieldChain: (host, request) => registered('fieldChain')?.fieldChain?.(host, request) ?? refused,
  }
}

/** Whether any registered source answers `key` (`host`: as `agentQuantitySource`). */
export const answersQuantities = (key: keyof AgentQuantitySource, host?: object | null): boolean =>
  !!answering(key, host)

/** A source loaded on its first use, so a route that never asks does not load its app's code. */
export function lazyAgentQuantitySource(
  load: () => Promise<AgentQuantitySource>,
  answers: readonly (keyof AgentQuantitySource)[],
): AgentQuantitySource {
  let loaded: Promise<AgentQuantitySource> | null = null
  const source = () => (loaded ??= load())
  const ask =
    <K extends keyof AgentQuantitySource>(key: K) =>
    async (host: AgentHostBase | null, request: never) => {
      const real = (await source())[key] as
        | ((host: AgentHostBase | null, request: never) => Promise<unknown>)
        | undefined
      return real ? real(host, request) : { refusal: NO_QUANTITY_SOURCE }
    }
  const out: AgentQuantitySource = {}
  for (const key of answers) (out as Record<string, unknown>)[key] = ask(key)
  return out
}
