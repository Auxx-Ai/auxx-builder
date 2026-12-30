/**
 * Takeoff (PDF schema 11): conditions are the measurement types of the takeoff kinds (polylength,
 * area, perimeter, count; A14), shown in the Takeoff section of the left panel as a tree with
 * folders (`records.takeoffFolders`); a condition's place saves on its type (`folderId`, `order`).
 * The Summary tab's current setup (`records.takeoffSummary`) and its named views
 * (`records.takeoffViews`) are saved here too. Nothing else is saved for a condition beyond what a
 * type holds.
 */
import type { PdfMeasurementKind } from './measurement'
import type { PdfDrawFrom, PdfMeasureTo, PdfPerimeterFrom } from './measurement-type'
import type { TakeoffTemplateLink } from '../../takeoff/contract/template'
import type { PdfFieldDefaults } from './field'

/**
 * The measurement kinds that are takeoff kinds (a type of one is a condition). Length dimensions
 * are not takeoff: a Linear condition draws polylength objects.
 */
export const PDF_TAKEOFF_KINDS = [
  'measure-polylength',
  'measure-area',
  'measure-perimeter',
  'measure-count',
] as const satisfies readonly PdfMeasurementKind[]
export type PdfTakeoffKind = (typeof PDF_TAKEOFF_KINDS)[number]

export const isTakeoffKind = (kind: string): kind is PdfTakeoffKind =>
  (PDF_TAKEOFF_KINDS as readonly string[]).includes(kind)

/**
 * Whether a type of `kind` may save a place in the Conditions panel (`folderId`, `order`,
 * `hiddenQuantities`): the takeoff kinds.
 */
export const savesConditionPlace = (kind: string): kind is PdfTakeoffKind => isTakeoffKind(kind)

/**
 * A condition's kind as the panel names it (K2, K5): Linear (polylength types; A14), Area,
 * Perimeter and Count.
 */
export type PdfConditionKind = 'linear' | 'area' | 'perimeter' | 'count'

export const conditionKindOf = (kind: PdfTakeoffKind): PdfConditionKind =>
  kind === 'measure-polylength'
    ? 'linear'
    : kind === 'measure-area'
      ? 'area'
      : kind === 'measure-perimeter'
        ? 'perimeter'
        : 'count'

/** The takeoff kind a condition kind is drawn with: `conditionKindOf` the other way. */
export const takeoffKindOf = (kind: PdfConditionKind): PdfTakeoffKind =>
  kind === 'linear'
    ? 'measure-polylength'
    : kind === 'area'
      ? 'measure-area'
      : kind === 'perimeter'
        ? 'measure-perimeter'
        : 'measure-count'

export const CONDITION_KIND_NAMES: Readonly<Record<PdfConditionKind, string>> = Object.freeze({
  linear: 'Linear',
  area: 'Area',
  perimeter: 'Perimeter',
  count: 'Count',
})

/** The quantity columns of a condition (OST's Quantity 1/2/3), by number. */
export const PDF_TAKEOFF_QUANTITY_NUMBERS = [1, 2, 3] as const
export type PdfTakeoffQuantityNumber = (typeof PDF_TAKEOFF_QUANTITY_NUMBERS)[number]

/** Folders nest at most this deep (a top-level folder is depth 1). */
export const TAKEOFF_FOLDER_MAX_DEPTH = 3

/** A folder of the Conditions panel; folders and conditions share one `order` per parent. */
export interface PdfTakeoffFolder {
  id: string
  name: string
  /** `null`: top level. */
  parentId: string | null
  /** Place among its siblings (folders and conditions). */
  order: number
  /**
   * A condition family (schema 35): what every condition in the folder (and in its folders)
   * inherits unless it sets the field itself. Absent: a folder for order only. Never empty.
   */
  family?: PdfConditionFamily
  /**
   * The tab or family of a cost book's takeoff template this folder is the project's copy of. It is
   * how the folder is matched, never its name, so two trades stay apart (WB44). Absent: a folder of
   * the project's or the PDF's own.
   */
  templateLink?: TakeoffTemplateLink
  /**
   * takeoff-fields.md F20 (schema 75): a workbook tab's hidden field columns, by field id, each once;
   * the tab shows a column for every other field its family uses. Stream J reads and writes it.
   * Absent: none hidden; never empty.
   */
  hiddenFields?: string[]
}

/**
 * The fields a family gives its conditions (CF2): field defaults, the quantity columns shown
 * (Quantity 1/2/3), guide entries. Not name, color or size.
 * Not `extra` and `classRecord` either (schema 90): they are read up the folders, never copied.
 */
export const PDF_FAMILY_FIELDS = [
  'hiddenQuantities',
  'guideEntryIds',
  // What the drawing reads, and the rules written as sentences.
  'drawFrom',
  'measureTo',
  'perimeterReads',
  // takeoff-fields.md F4, F9 (schema 75): read up the folder chain, never copied onto conditions.
  'fieldDefaults',
  'fieldZoneOptOut',
  'fieldVaryingDefaults',
] as const
export type PdfFamilyField = (typeof PDF_FAMILY_FIELDS)[number]

/**
 * WE30, WE8 (schema 90): what a family's work-item lines take their class from, in place of the
 * class a pricing gave: a cost book record by code (exactly one of `assemblyCode` and `itemCode`)
 * and, once resolved, by id. It prices nothing, reads no field and splits no line. The shape of
 * `AgentClassRecord` (`src/agent/core/quantities.ts`) and `WorkItemClassRecord`
 * (`src/takeoff/contract/work-item-quantities.ts`).
 */
export interface PdfClassRecord {
  bookId: string
  assemblyCode?: string
  itemCode?: string
  /** The record's id in `bookId`; absent: read by code. */
  recordId?: string
}

/** A family's values; each as the condition saves it, so a condition takes it verbatim. */
export interface PdfConditionFamily {
  /**
   * concrete-template-fields.md, bug 7 (schema 87): what a new condition of the family is drawn as,
   * from the template's Drawn as, read up the folders. Absent: the kind of its first condition.
   */
  drawnAs?: PdfConditionKind
  /**
   * WE23 (schema 90): the family's conditions are extras ("Decks › Extras"), and so are those of
   * the families under it (`isExtraCondition`). Read up the folders, never copied onto conditions,
   * and not in `PDF_FAMILY_FIELDS`. Only `true`; absent: not marked here.
   */
  extra?: true
  /**
   * WE30 (schema 90): the book record the work-item lines of the family's rows are classed as
   * (`PdfClassRecord`); the nearest family giving one wins (`conditionClassRecord`). Copied from
   * the book's template family on Apply, and carried from the family's old pricing by the upgrade.
   * Read up the folders, never copied onto conditions. Absent: none here.
   */
  classRecord?: PdfClassRecord
  hiddenQuantities?: PdfTakeoffQuantityNumber[]
  guideEntryIds?: string[]
  /**
   * takeoff-fields.md F4, F5 level 6 (schema 75): the family's default of each field, a constant or
   * a formula, by field id; a condition's own wins. Stream H adds it to `PDF_FAMILY_FIELDS` with
   * `fieldZoneOptOut`; stream A resolves it. Absent: none. The upgrade leaves it empty on a family
   * that had nothing else, so the folder stays a family.
   */
  fieldDefaults?: PdfFieldDefaults
  /** F9 (schema 75): the field ids whose zones and views the family's conditions ignore, each once. */
  fieldZoneOptOut?: string[]
  /** VF28: as `PdfMeasurementType.fieldVaryingDefaults`, for the family's conditions. */
  fieldVaryingDefaults?: string[]
  /**
   * F19 (schema 75): the number and length fields, by id, its conditions show in the bar, read up
   * the folders like `fieldDefaults` and never copied; a condition's own list wins. Absent: the
   * family above's, else the fields given a constant default. Empty: none.
   */
  barFields?: string[]
  /**
   * The inputs the drawing reads (WB57); since schema 75 by field id (F8).
   */
  drawFrom?: PdfDrawFrom
  /** A rule, areas and perimeters only take it (WB47). */
  measureTo?: Exclude<PdfMeasureTo, 'inside'>
  /** A rule, areas and perimeters only take it (WB48). */
  perimeterReads?: PdfPerimeterFrom
  /**
   * CF6: the conditions take shades of this border color by size (lighter is smaller), the
   * family's ramp; absent: off (each keeps its own color).
   */
  shadeBySize?: { color: string }
  /**
   * The schedules whose new conditions land in this family (Take off beams, columns from the column
   * schedule, accepted slab regions), so a template names a family per schedule kind. Not inherited
   * by the conditions.
   */
  scheduleKinds?: PdfScheduleTarget[]
}

/**
 * What makes conditions from the drawing: the beam, column and footing schedules and the slab
 * regions by role, mats and slabs on grade or suspended decks and infill.
 */
export const PDF_SCHEDULE_TARGETS = ['beam', 'column', 'footing', 'slab-on-grade', 'deck'] as const
export type PdfScheduleTarget = (typeof PDF_SCHEDULE_TARGETS)[number]
export const PDF_SCHEDULE_TARGET_LABELS: Readonly<Record<PdfScheduleTarget, string>> = {
  beam: 'Beam schedule',
  column: 'Column schedule',
  footing: 'Footing schedule',
  'slab-on-grade': 'Slabs on grade',
  deck: 'Suspended decks',
}

/**
 * One breakdown level of the Summary (K4). Zone sets add `{ kind: 'zone-set', setId }`; until then
 * a saved zone-set level breaks down into "(No zone)". A custom column's values (schema 23) add `{
 * kind: 'column', columnId }`, a Markups List custom column id (a missing one breaks down into one
 * blank line).
 */
export type PdfTakeoffBreakdown =
  | { kind: 'page' }
  | { kind: 'layer' }
  | { kind: 'status' }
  /** @deprecated Since schema 75: `field` (the upgrade, `upgrade-v74.ts`, converts it). */
  | { kind: 'zone-set'; setId: string }
  | { kind: 'column'; columnId: string }
  /**
   * takeoff-fields.md (schema 75): the values of a field of `records.fields` (a former set's level
   * names the set's field, which kept its id). A stale field id breaks down into "(No value)".
   */
  | { kind: 'field'; fieldId: string }
export const PDF_TAKEOFF_BREAKDOWN_KINDS = [
  'page',
  'layer',
  'status',
  'zone-set',
  'column',
  'field',
] as const
export const TAKEOFF_BREAKDOWN_MAX_LEVELS = 3

/** The Summary's built-in columns (K4), in their default order. */
export const PDF_TAKEOFF_SUMMARY_COLUMNS = [
  'condition',
  'kind',
  'quantity1',
  'quantity2',
  'quantity3',
  /**
   * Quantity 1, 2 and 3 with each object's waste; the quantities themselves are neat.
   */
  'quantity1-waste',
  'quantity2-waste',
  'quantity3-waste',
  'objects',
  'waste',
  'height-depth',
  'slope',
  /** The segments of Linear conditions, whatever their Quantity 3 shows. */
  'segments',
  /** The Outer, Inner and Total loop lengths of Area and Perimeter conditions. */
  'outer-length',
  'inner-length',
  'total-length',
  /** pdf-sized-counts.md (SC6): a sized count's quantities, whatever its slots show; Volume of any kind. */
  'footprint-area',
  'count-perimeter',
  'contact-area',
  'volume',
] as const
export type PdfTakeoffSummaryColumnId = (typeof PDF_TAKEOFF_SUMMARY_COLUMNS)[number]
/** A Summary column: a built-in one, or a custom column of the Markups List (`custom:<id>`). */
export type PdfTakeoffSummaryColumnKey = PdfTakeoffSummaryColumnId | `custom:${string}`

export const isBuiltinSummaryColumn = (key: string): key is PdfTakeoffSummaryColumnId =>
  (PDF_TAKEOFF_SUMMARY_COLUMNS as readonly string[]).includes(key)

export interface PdfTakeoffSummaryColumn {
  id: PdfTakeoffSummaryColumnKey
  /** CSS px; `null`: the column's natural width. */
  widthPx: number | null
}

/** A zone of a set, by name (zones of one name on several pages are one zone). */
export interface PdfTakeoffZoneRef {
  /**
   * The field the zones give a value of (schema 75; before it `setId`, the set whose field kept its
   * id). The upgrade renames it (`upgrade-v74.ts`).
   */
  fieldId: string
  name: string
}

/** The Summary's filter; an empty list means every value. Stale ids are allowed. */
export interface PdfTakeoffSummaryFilter {
  conditionIds: string[]
  folderIds: string[]
  pageIds: string[]
  layerIds: string[]
  statusIds: string[]
  zoneIds: PdfTakeoffZoneRef[]
}

export const PDF_TAKEOFF_SORT_DIRECTIONS = ['ascending', 'descending'] as const

export interface PdfTakeoffSummarySort {
  columnId: PdfTakeoffSummaryColumnKey
  direction: (typeof PDF_TAKEOFF_SORT_DIRECTIONS)[number]
}

/** The Summary tab's setup (the current one, and each named view's). */
export interface PdfTakeoffSummarySetup {
  /** 0 to 3 levels. */
  breakdown: PdfTakeoffBreakdown[]
  /** Shown columns in order; at least one, each at most once. */
  columns: PdfTakeoffSummaryColumn[]
  /** `null`: panel order. Sorts conditions among their siblings. */
  sort: PdfTakeoffSummarySort | null
  filter: PdfTakeoffSummaryFilter
}

/** A named Summary view (K4). */
export interface PdfTakeoffView {
  id: string
  /** Unique among the views (case-insensitive). */
  name: string
  setup: PdfTakeoffSummarySetup
}

export const DEFAULT_TAKEOFF_SUMMARY_COLUMNS: readonly PdfTakeoffSummaryColumnId[] = Object.freeze([
  'condition',
  'kind',
  'quantity1',
  'quantity2',
  'quantity3',
])

export function emptyTakeoffSummaryFilter(): PdfTakeoffSummaryFilter {
  return { conditionIds: [], folderIds: [], pageIds: [], layerIds: [], statusIds: [], zoneIds: [] }
}

/** The Summary setup of a new or upgraded document: broken down by Page. */
export function defaultTakeoffSummarySetup(): PdfTakeoffSummarySetup {
  return {
    breakdown: [{ kind: 'page' }],
    columns: DEFAULT_TAKEOFF_SUMMARY_COLUMNS.map((id) => ({ id, widthPx: null })),
    sort: null,
    filter: emptyTakeoffSummaryFilter(),
  }
}
