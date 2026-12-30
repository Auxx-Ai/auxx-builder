/**
 * The Markups List's columns (PDF-3 plan): heading, alignment, the quantity a measurement column
 * totals, and which columns are edited in the cell (Status, Subject, Layer and Label). The shown
 * columns, their order and widths are the document's list setup (`records.markupsList`,
 * `src/pdf/model/markups-list.ts`).
 */
import type { PdfMeasureQuantityKind } from '../measure/format'
import type { PdfMarkupKind } from '../model/markup'
import {
  fieldSourceColumnIdOf,
  PDF_MARKUPS_LIST_COLUMNS,
  type PdfMarkupsListColumnId,
  type PdfMarkupsListColumnKey,
} from '../model/markups-list'

/** The quantity columns: summed in subtotals and totals, and written as plain numbers in the CSV. */
export const MARKUPS_LIST_QUANTITY_COLUMNS = [
  'length',
  'area',
  'volume',
  'wall-area',
  'outer-length',
  'inner-length',
  'total-length',
  'footprint-area',
  'count-perimeter',
  'contact-area',
  'count',
  'length-waste',
  'area-waste',
  'volume-waste',
  'wall-area-waste',
  'count-waste',
] as const satisfies readonly PdfMarkupsListColumnId[]
export type MarkupsListQuantityColumn = (typeof MARKUPS_LIST_QUANTITY_COLUMNS)[number]

/** The quantity each quantity column holds (`formatMeasureQuantity`, `measureQuantityInUnit`). */
export const COLUMN_QUANTITY: Readonly<Record<MarkupsListQuantityColumn, PdfMeasureQuantityKind>> =
  Object.freeze({
    length: 'length',
    area: 'area',
    volume: 'volume',
    'wall-area': 'wall-area',
    'outer-length': 'length',
    'inner-length': 'length',
    'total-length': 'length',
    'footprint-area': 'area',
    'count-perimeter': 'length',
    'contact-area': 'area',
    count: 'count',
    'length-waste': 'length',
    'area-waste': 'area',
    'volume-waste': 'volume',
    'wall-area-waste': 'wall-area',
    'count-waste': 'count',
  })

/** The with-waste columns and the neat column each adds waste to. */
export const WASTE_COLUMNS = Object.freeze({
  'length-waste': 'length',
  'area-waste': 'area',
  'volume-waste': 'volume',
  'wall-area-waste': 'wall-area',
  'count-waste': 'count',
} as const satisfies Partial<Record<MarkupsListQuantityColumn, MarkupsListQuantityColumn>>)
export type MarkupsListWasteColumn = keyof typeof WASTE_COLUMNS

export const isQuantityColumn = (id: string): id is MarkupsListQuantityColumn =>
  (MARKUPS_LIST_QUANTITY_COLUMNS as readonly string[]).includes(id)

/** The columns edited in the cell (M6), with the editor each uses. */
export const MARKUPS_LIST_EDITABLE_COLUMNS = Object.freeze({
  status: 'select',
  subject: 'text',
  layer: 'select',
  label: 'text',
  // A note's text when it is one plain paragraph (`isMarkupsListCellEditable`).
  comments: 'text',
} as const)
export type MarkupsListEditableColumn = keyof typeof MARKUPS_LIST_EDITABLE_COLUMNS

export const isEditableColumn = (id: string): id is MarkupsListEditableColumn =>
  Object.hasOwn(MARKUPS_LIST_EDITABLE_COLUMNS, id)

/**
 * The set-wide list's File column: the member a markup is in, always first and never saved in a
 * document's list setup (so neither sorted by its header nor resized for good).
 */
export const MARKUPS_LIST_FILE_COLUMN = 'file' as const
export type MarkupsListFileColumn = typeof MARKUPS_LIST_FILE_COLUMN

/**
 * The Factor column (in place of `PSC-3`'s multipliers): how many times a markup counts by its
 * Repeat ("×9", "×4, ×9" across parts). Shown after the quantity columns whenever anything in the
 * document sets Repeat; not saved in the list setup (neither sorted by its header nor resized for
 * good).
 */
export const MARKUPS_LIST_FACTOR_COLUMN = 'factor' as const
export type MarkupsListFactorColumn = typeof MARKUPS_LIST_FACTOR_COLUMN

/**
 * A field's column of the list: its value per markup, the values of its parts joined. Saved as
 * `zone:<field id>`, the key a category set's column had, so a list saved before the fields upgrade
 * keeps the column where the set's id became its field's.
 */
export const fieldColumnKey = (fieldId: string): PdfMarkupsListColumnKey =>
  `zone:${fieldId}` as PdfMarkupsListColumnKey

/** The field id of a list column key (`fieldColumnKey`), or `null` for another column. */
export const fieldColumnIdOf = (key: string): string | null =>
  key.startsWith('zone:') ? key.slice('zone:'.length) : null

/**
 * A field's Source column: where its value comes from, as text ("Zone Podium", "By hand",
 * "Formula", "Default"), for sorting and the CSV. Off by default, in the columns picker.
 */
export const fieldSourceColumnKey = (fieldId: string): PdfMarkupsListColumnKey =>
  `field-source:${fieldId}`

export { fieldSourceColumnIdOf }

/** A column the list adds itself, never in the saved setup: File and Factor. */
export const isUnsavedListColumn = (
  id: string,
): id is MarkupsListFileColumn | MarkupsListFactorColumn =>
  id === MARKUPS_LIST_FILE_COLUMN || id === MARKUPS_LIST_FACTOR_COLUMN

export interface MarkupsListColumnInfo {
  /**
   * A built-in column, `custom:<id>` (`customColumnInfo`), the set-wide list's File column or the
   * Factor column.
   */
  id: PdfMarkupsListColumnKey | MarkupsListFileColumn | MarkupsListFactorColumn
  heading: string
  align: 'left' | 'right'
  numeric: boolean
}

const HEADINGS: Readonly<Record<PdfMarkupsListColumnId, string>> = Object.freeze({
  subject: 'Subject',
  label: 'Label',
  kind: 'Kind',
  // The type of a measurement: a condition for the takeoff kinds.
  type: 'Condition',
  page: 'Page',
  scale: 'Scale',
  status: 'Status',
  layer: 'Layer',
  author: 'Author',
  date: 'Date',
  modified: 'Modified',
  comments: 'Comments',
  length: 'Length',
  area: 'Area',
  volume: 'Volume',
  'wall-area': 'Wall area',
  'outer-length': 'Outer length',
  'inner-length': 'Inner length',
  'total-length': 'Total length',
  'footprint-area': 'Footprint area',
  'count-perimeter': 'Perimeter (count)',
  'contact-area': 'Contact area',
  count: 'Count',
  mark: 'Mark',
  size: 'Size',
  rotation: 'Rotation',
  height: 'Height',
  inputs: 'Inputs',
  slope: 'Slope',
  waste: 'Waste',
  formulas: 'Formulas',
  'length-waste': 'Length + waste',
  'area-waste': 'Area + waste',
  'volume-waste': 'Volume + waste',
  'wall-area-waste': 'Wall area + waste',
  'count-waste': 'Count + waste',
  warning: 'Warning',
  'file-name': 'File name',
})

const RIGHT_ALIGNED: readonly PdfMarkupsListColumnId[] = [
  ...MARKUPS_LIST_QUANTITY_COLUMNS,
  'rotation',
  'height',
  'slope',
  'waste',
]

/** A column's width before the user resizes it (`widthPx` null), CSS px. */
const DEFAULT_WIDTHS: Readonly<Record<PdfMarkupsListColumnId, number>> = Object.freeze({
  subject: 160,
  label: 160,
  kind: 100,
  type: 130,
  page: 70,
  scale: 110,
  status: 110,
  layer: 110,
  author: 110,
  date: 140,
  modified: 140,
  comments: 90,
  length: 100,
  area: 100,
  volume: 100,
  'wall-area': 100,
  'outer-length': 100,
  'inner-length': 100,
  'total-length': 100,
  'footprint-area': 110,
  'count-perimeter': 110,
  'contact-area': 110,
  count: 80,
  mark: 90,
  size: 130,
  rotation: 80,
  height: 90,
  inputs: 200,
  slope: 80,
  waste: 80,
  formulas: 200,
  'length-waste': 120,
  'area-waste': 120,
  'volume-waste': 120,
  'wall-area-waste': 130,
  'count-waste': 110,
  warning: 160,
  'file-name': 160,
})

/** The width of a custom column before the user resizes it, CSS px. */
export const CUSTOM_COLUMN_DEFAULT_WIDTH = 120

/** The File column's width, CSS px. */
const FILE_COLUMN_WIDTH = 160

export const markupsListDefaultWidth = (
  id: PdfMarkupsListColumnKey | MarkupsListFileColumn | MarkupsListFactorColumn,
): number =>
  id === MARKUPS_LIST_FILE_COLUMN
    ? FILE_COLUMN_WIDTH
    : id === MARKUPS_LIST_FACTOR_COLUMN
      ? FACTOR_COLUMN_WIDTH
      : ((DEFAULT_WIDTHS as Readonly<Record<string, number>>)[id] ?? CUSTOM_COLUMN_DEFAULT_WIDTH)

/** The Factor column's width, CSS px. */
const FACTOR_COLUMN_WIDTH = 90

/** The Factor column. */
export const MARKUPS_LIST_FACTOR_COLUMN_INFO: MarkupsListColumnInfo = Object.freeze({
  id: MARKUPS_LIST_FACTOR_COLUMN,
  heading: 'Factor',
  align: 'right',
  numeric: true,
})

/** The File column of the set-wide list. */
export const MARKUPS_LIST_FILE_COLUMN_INFO: MarkupsListColumnInfo = Object.freeze({
  id: MARKUPS_LIST_FILE_COLUMN,
  heading: 'File',
  align: 'left',
  numeric: false,
})

export function markupsListColumnInfo(id: PdfMarkupsListColumnId): MarkupsListColumnInfo {
  const right = RIGHT_ALIGNED.includes(id)
  return { id, heading: HEADINGS[id], align: right ? 'right' : 'left', numeric: right }
}

/** Every column the list offers, in the default order (the column picker's order). */
export const MARKUPS_LIST_COLUMN_INFO: readonly MarkupsListColumnInfo[] = Object.freeze(
  PDF_MARKUPS_LIST_COLUMNS.map(markupsListColumnInfo),
)

/** The name of a markup kind in the Kind column and the kind filter. */
export const MARKUP_KIND_NAMES: Readonly<Record<PdfMarkupKind, string>> = Object.freeze({
  pen: 'Pen',
  highlighter: 'Highlighter',
  'text-markup': 'Text markup',
  line: 'Line',
  arrow: 'Arrow',
  polyline: 'Polyline',
  polygon: 'Polygon',
  rectangle: 'Rectangle',
  ellipse: 'Ellipse',
  cloud: 'Cloud',
  'text-box': 'Text box',
  callout: 'Callout',
  note: 'Note',
  stamp: 'Stamp',
  image: 'Image',
  link: 'Link',
  zone: 'Zone',
  'measure-length': 'Linear dimension',
  'measure-polylength': 'Linear',
  'measure-area': 'Area',
  'measure-perimeter': 'Perimeter',
  'measure-count': 'Count',
  'measure-angle': 'Angle',
  'measure-radius': 'Radius',
  'measure-diameter': 'Diameter',
  'measure-arc-length': 'Arc length',
})
