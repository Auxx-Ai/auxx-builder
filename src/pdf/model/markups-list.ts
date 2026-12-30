/**
 * The Markups List setup (schema 3): `records.markupsList`, the document's one list setup (columns,
 * widths, filter, sort, grouping), saved with the document as a schedule is with a design. Rows are
 * computed, never saved.
 */
import type { PdfTakeoffZoneRef } from './takeoff'
import type { PdfMarkupKind } from './markup'
import type { PdfZoneColumnKey } from './zone'

/** Every column the list offers (plan "Columns"), in their default order. */
export const PDF_MARKUPS_LIST_COLUMNS = [
  'subject',
  'label',
  'kind',
  'type',
  'page',
  'scale',
  'status',
  'layer',
  'author',
  'date',
  'modified',
  'comments',
  'length',
  'area',
  'volume',
  'wall-area',
  // The loop lengths of areas and perimeters.
  'outer-length',
  'inner-length',
  'total-length',
  // A sized count's quantities; its Volume shares `volume`.
  'footprint-area',
  'count-perimeter',
  'contact-area',
  'count',
  // A count's points: filled on its point rows; a count's row lists its marks and its condition's
  // size.
  'mark',
  'size',
  'rotation',
  // Height and the inputs in force: each item's on its point row; a count's row reads Varies where
  // its items differ.
  'height',
  'inputs',
  'slope',
  'waste',
  // The formulas a condition adds, as written on one object.
  'formulas',
  // The quantities with the markup's waste; the quantity columns above are neat.
  'length-waste',
  'area-waste',
  'volume-waste',
  'wall-area-waste',
  'count-waste',
  'warning',
  // pdf-images-for-agents.md: the file an image markup was placed from.
  'file-name',
] as const
export type PdfMarkupsListColumnId = (typeof PDF_MARKUPS_LIST_COLUMNS)[number]

/**
 * Custom column kinds (Bluebeam's `/BSIAnnotColumns` subtypes): `text` free text, `number` a
 * number, `choice` one of a list, `formula` computed over the markup's quantities; `rule` (schema
 * 23) the label of the first band whose condition holds, computed per zone part and never saved on
 * a markup.
 */
export const PDF_CUSTOM_COLUMN_KINDS = ['text', 'number', 'choice', 'formula', 'rule'] as const
export type PdfCustomColumnKind = (typeof PDF_CUSTOM_COLUMN_KINDS)[number]

/** The kinds whose values are computed, never saved on a markup (`customValues`). */
export const COMPUTED_CUSTOM_COLUMN_KINDS: readonly PdfCustomColumnKind[] = ['formula', 'rule']

/**
 * A band of a rule column: `when` a formula giving true or false (`[Clear height] <= 10'`), its
 * `label` the column's text and an optional `value` (a rate) formulas may read.
 */
export interface PdfRuleBand {
  /** Not blank. */
  when: string
  /** Not blank. */
  label: string
  value?: number
}

/** A rule column's value when no band holds; absent: none ("—", "without a band"). */
export interface PdfRuleOtherwise {
  label: string
  value?: number
}

/**
 * How a typed number divides over a markup's zone parts: `share` scaled by each part's share (a
 * total), `whole` the same in every part (a rate). Absent: `share`.
 */
export const PDF_CUSTOM_NUMBER_SPLITS = ['share', 'whole'] as const
export type PdfCustomNumberSplit = (typeof PDF_CUSTOM_NUMBER_SPLITS)[number]

/**
 * A custom column of the Markups List: `markupsList.customColumns`, read from and written back to
 * Bluebeam's `/BSIAnnotColumns` (catalog) and each markup's `/BSIColumnData` (values in column
 * order). Values are saved on the markup (`markup.customValues[column.id]`).
 */
export interface PdfCustomColumn {
  id: string
  /** Unique among the custom columns (case-insensitive); Bluebeam's column name. */
  name: string
  kind: PdfCustomColumnKind
  /** `choice` only: the choices, at least one, unique. */
  choices?: string[]
  /**
   * `formula` only: Bluebeam's expression over quantities in brackets (`"[Length] * 2"`), kept as
   * the file writes it; evaluated by the list.
   */
  expression?: string
  /** `number` and `formula` only: decimals shown, 0 to `DECIMAL_PLACES_MAX`; absent: as typed. */
  decimals?: number
  /** `number` only: how a value divides over zone parts (`PdfCustomNumberSplit`); absent: `share`. */
  split?: PdfCustomNumberSplit
  /** `rule` only: the bands in order (at least one); the first that holds gives the value. */
  bands?: PdfRuleBand[]
  /** `rule` only: the value when no band holds; absent: none. */
  otherwise?: PdfRuleOtherwise
  /** Unmodeled keys of the imported column dictionary, serialized (`"<< … >>"`), written back. */
  extra?: string
}

/** A custom column in `columns` and `sort`: `custom:<column id>`. */
export type PdfCustomColumnKey = `custom:${string}`
/** A field's Source column: `field-source:<field id>`. */
export type PdfFieldSourceColumnKey = `field-source:${string}`
/** A column the list can show: a built-in one, a custom one, a zone set's or a field's source. */
export type PdfMarkupsListColumnKey =
  | PdfMarkupsListColumnId
  | PdfCustomColumnKey
  | PdfZoneColumnKey
  | PdfFieldSourceColumnKey

/** The field id of a Source column's key, or `null` for another column. */
export const fieldSourceColumnIdOf = (key: string): string | null =>
  key.startsWith('field-source:') ? key.slice('field-source:'.length) : null

export const customColumnKey = (columnId: string): PdfCustomColumnKey => `custom:${columnId}`
/** The custom column id of a key, or `null` for a built-in column. */
export const customColumnIdOf = (key: string): string | null =>
  key.startsWith('custom:') ? key.slice('custom:'.length) : null

/** Whether a list column key is a built-in column (not `custom:…` or `zone:…`). */
export const isBuiltinListColumn = (key: string): key is PdfMarkupsListColumnId =>
  (PDF_MARKUPS_LIST_COLUMNS as readonly string[]).includes(key)

/** One shown column, in display order; a column not listed is hidden. */
export interface PdfMarkupsListColumn {
  id: PdfMarkupsListColumnKey
  /** CSS px; `null`: the column's natural width. */
  widthPx: number | null
}

/**
 * The list's filter; an empty list means every value. Ids that no longer exist (a deleted layer,
 * status, type or page) are allowed and match nothing.
 */
export interface PdfMarkupsListFilter {
  kinds: PdfMarkupKind[]
  subjects: string[]
  typeIds: string[]
  pageIds: string[]
  statusIds: string[]
  layerIds: string[]
  authors: string[]
  /**
   * Zones by set and name (schema 14): a markup passes when, for every set named, it lies in one of
   * that set's chosen zones (its quantities stay whole). Absent or empty: every markup.
   */
  zones?: PdfTakeoffZoneRef[]
  /**
   * Overridden text (schema 37): only dimensions whose Replace is on. Absent: every markup (never
   * saved `false`).
   */
  overriddenText?: true
  /** Free text search; empty: none. */
  text: string
}

export const PDF_MARKUPS_LIST_SORT_DIRECTIONS = ['ascending', 'descending'] as const
export type PdfMarkupsListSortDirection = (typeof PDF_MARKUPS_LIST_SORT_DIRECTIONS)[number]

export interface PdfMarkupsListSort {
  columnId: PdfMarkupsListColumnKey
  direction: PdfMarkupsListSortDirection
}

/** Grouping (plan: Subject by default), with a subtotal per group and a total. */
export const PDF_MARKUPS_LIST_GROUPINGS = [
  'subject',
  'type',
  'page',
  'status',
  'layer',
  'author',
  'none',
] as const
export type PdfMarkupsListGrouping = (typeof PDF_MARKUPS_LIST_GROUPINGS)[number]
/**
 * What the list groups by: a built-in grouping, or a custom column's value (`custom:<column id>`;
 * schema 23).
 */
export type PdfMarkupsListGroupBy = PdfMarkupsListGrouping | PdfCustomColumnKey
export const isBuiltinGrouping = (groupBy: string): groupBy is PdfMarkupsListGrouping =>
  (PDF_MARKUPS_LIST_GROUPINGS as readonly string[]).includes(groupBy)

export interface PdfMarkupsListSetup {
  /** Shown columns in order; at least one, each at most once. */
  columns: PdfMarkupsListColumn[]
  filter: PdfMarkupsListFilter
  /** `null`: creation order. */
  sort: PdfMarkupsListSort | null
  groupBy: PdfMarkupsListGroupBy
  /** Custom columns, in Bluebeam's column order; shown when listed in `columns`. */
  customColumns: PdfCustomColumn[]
}

/** The columns a new list shows. */
export const DEFAULT_MARKUPS_LIST_COLUMNS: readonly PdfMarkupsListColumnId[] = Object.freeze([
  'subject',
  'label',
  'page',
  'status',
  'layer',
  'author',
  'date',
  'comments',
  'length',
  'area',
  'count',
])

export function emptyMarkupsListFilter(): PdfMarkupsListFilter {
  return {
    kinds: [],
    subjects: [],
    typeIds: [],
    pageIds: [],
    statusIds: [],
    layerIds: [],
    authors: [],
    text: '',
  }
}

/** The setup of a new or upgraded document. */
export function defaultMarkupsListSetup(): PdfMarkupsListSetup {
  return {
    columns: DEFAULT_MARKUPS_LIST_COLUMNS.map((id) => ({ id, widthPx: null })),
    filter: emptyMarkupsListFilter(),
    sort: null,
    groupBy: 'subject',
    customColumns: [],
  }
}
