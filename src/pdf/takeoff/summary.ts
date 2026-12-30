/**
 * The Summary as rows of the grid (`DataGrid`): one row per condition in panel order (folders as
 * group headers with a subtotal per unit), each expandable into up to three breakdown levels among
 * Field, Page, Layer and Status, and a grand total line per unit at the bottom (never a sum across
 * units). Every value is a sum of `takeoffObjectQuantities`, so the Summary agrees with the panel
 * and the Markups List.
 *
 * A Column level groups the pieces of each object by a choice or rule column's value there
 * (`columnGroups`): "Deck by Shoring band".
 *
 * The zone filter keeps only the parts with the chosen values of a field (`restrictObjectToZones`),
 * so quantities split, not repeat.
 *
 * Repeat (in place of the per-set multipliers of `PSC-3`) multiplies every line's quantities, loop
 * lengths, extra quantities and number and formula column sums per part, and so do Levels copies
 * (F11: ×9 at two levels counts 18; `multipliedObject`, `multiplier.ts`, `repeat.ts`); the Objects
 * column stays the drawn objects, and a quantity cell's tooltip names the factors ("Counted ×18
 * (Repeat and copies)").
 *
 * Takeoff fields (F6, F21): a Field level (`{ kind: 'field' }`) groups the parts of each object by
 * the choice field's value (`splitObjectByField`, `summary-scan.ts`), a part per value of a copies
 * field (Levels); a field whose "Split rows by this" is on is offered first.
 *
 * The rows and columns are the grid's: typed values by column id (`SummaryQuantity` for quantities
 * and lengths, numbers for counts, percentages and custom sums), each formatted by its column's
 * field. Folders are group headers, subtotals group footers, the totals per unit grand-total rows,
 * and breakdown, By edge tag and allowance rows `child` rows under their condition's line. The CSV
 * is the grid's writer (`gridCsv`) over these rows.
 *
 * A linked item across a seam counts as one object, and under its condition is one row with its
 * pieces under that, one per sheet, each at its own sheet's scale.
 *
 * A count whose items hold their own values is one object too (`drawnObjectCount`), read as its
 * pieces (`countItemPieces`): `sheets.objects` gives them, so a line adds them up as any objects.
 */
import { naturalCollator } from '../../units/collation'
import { SEAM_ROW_PREFIX } from './seam-parts'
import { type FamilyNames, NO_FAMILY_NAMES, shownFamilyName } from '../../takeoff/family-label'
import { conditionSizes, type PdfFormulaQuantity } from '../model/measurement-type'
import { gridCsv } from '../../ui/grid/csv'
import {
  DEFAULT_FORMAT,
  type GridColumn,
  type GridField,
  numberField,
  type Quantity,
  textField,
} from '../../ui/grid/fields'
import type { GridCellMark, GridRow } from '../../ui/grid/types'
import type { PdfMeasureFormat } from '../model/calibration'
import type { PdfDocument } from '../model/document'
import { withLevelColumns } from '../measure/chain'
import { customColumnIdOf, customColumnKey, type PdfCustomColumn } from '../model/markups-list'
import {
  CONDITION_KIND_NAMES,
  conditionKindOf,
  isBuiltinSummaryColumn,
  type PdfTakeoffBreakdown,
  type PdfTakeoffQuantityNumber,
  type PdfTakeoffSummaryColumnId,
  type PdfTakeoffSummaryColumnKey,
  type PdfTakeoffSummarySetup,
} from '../model/takeoff'
import {
  conditionsOf,
  type PdfCondition,
  takeoffChildren,
  takeoffFolderSubtree,
  type TakeoffSibling,
} from '../model/takeoff-tree'
import {
  formatMeasureQuantity,
  formatMeasureSlope,
  formatWaste,
  measureQuantityInUnit,
  type PdfMeasureQuantityKind,
} from '../measure/format'
import {
  columnFieldIds,
  customColumnInfo,
  customColumnOfKey,
  formatCustomNumber,
  formulaFieldsOf,
} from '../list/custom-columns'
import { customPortionNumber, entryOfObject, type MarkupsListEntry } from '../list/entries'
import { markupsListEntriesInDocument } from '../list/entries-scan'
import { quantityUnitLabel } from '../list/table'
import { categoryKey } from '../model/zone'
import type { ObjectFilter, SheetQuery } from '../store/types'
import { hasTaggableEdges } from '../model/edge-tags'
import {
  addEdgeLengths,
  edgeTagLengths,
  objectEdgeLengths,
  type PdfEdgeLengths,
} from './edge-lengths'
import { conditionTypeQuantityDef } from '../measure/condition-quantities'
import { conditionFormulaFields } from '../measure/condition-formulas'
import { multiplierFactor, portionsMultiplier } from './multiplier'
import { repeatText } from './repeat'
import type { PdfField } from '../model/field'
import { countMarkLines, MARK_ROW_PREFIX, NO_MARK_LABEL } from './mark-breakdown'
import {
  multipliedObject,
  splitObjectByField,
  type TakeoffExtraQuantities,
  type TakeoffObjectQuantities,
  type ZonedObjectQuantities,
  type ZonePortion,
  type ZoneRestriction,
} from './quantities'

/**
 * A Summary quantity, length or slope (TE9): the amount in its unit, as the grid's `Quantity` (so
 * a copy and the CSV's plain numbers write the number and the unit), and the sum it is written
 * from in the measure format.
 */
export interface SummaryQuantity extends Quantity {
  /** The sum in real mm, mm² or mm³, a count, or a slope's radians. */
  base: number
  quantity: PdfMeasureQuantityKind | 'slope'
  format: PdfMeasureFormat | null
  /** Text written as is (an allowance's result, "412 ea"). */
  text?: string
}

/**
 * A Summary row: the grid's row with the objects it stands for. A condition is a `line`, a
 * folder a `group-header`, a subtotal a `group-footer`, a total per unit a `grand-total`;
 * breakdown, By edge tag and allowance rows are `child` rows.
 */
export interface SummaryRow extends GridRow {
  /** The objects a click selects and zooms to. */
  markupIds: readonly string[]
  /** A condition row's condition (double-click opens its dialog). */
  conditionId?: string
  /** An expandable row: its expansion key (`expandable` and `expanded` say the rest). */
  expandKey?: string
  /** A total or subtotal line of with-waste sums. */
  totalWaste?: boolean
}

/** A Summary column: the grid's, by its setup key. */
export interface SummaryColumn extends GridColumn {
  id: PdfTakeoffSummaryColumnKey
}

export interface SummaryTable {
  /** The shown columns, in the setup's order (headings with the unit the conditions agree on). */
  columns: readonly SummaryColumn[]
  /** The columns the setup leaves out, the custom columns after the built-in ones (Show hidden columns). */
  extraColumns: readonly SummaryColumn[]
  rows: readonly SummaryRow[]
  /** Every expandable key (Expand all). */
  expandKeys: readonly string[]
  /** Conditions in the document (before the filter). */
  conditionCount: number
}

/**
 * An allowance of the takeoff checklist: an Assumed item's live result, shown as a row under the
 * condition it is written to. It is not added to the condition's quantities or the totals here (its
 * unit may differ, `ea` against `LF`); the estimate reads it with the condition's measures.
 */
export interface SummaryAllowance {
  itemId: string
  title: string
  /** The result as shown ("412 ea"). */
  text: string
  value: number
  unit: string
}

export interface SummaryTableOptions {
  /** Expanded rows (`expandKey`s). */
  expanded?: ReadonlySet<string>
  /** The checklist's allowances by condition id. */
  allowances?: ReadonlyMap<string, readonly SummaryAllowance[]>
  /** WB75: how the books name their families. */
  familyNames?: FamilyNames
}

const BUILTIN_HEADINGS: Readonly<Record<PdfTakeoffSummaryColumnId, string>> = Object.freeze({
  condition: 'Condition',
  kind: 'Kind',
  quantity1: 'Quantity 1',
  quantity2: 'Quantity 2',
  quantity3: 'Quantity 3',
  'quantity1-waste': 'Quantity 1 + waste',
  'quantity2-waste': 'Quantity 2 + waste',
  'quantity3-waste': 'Quantity 3 + waste',
  objects: 'Objects',
  waste: 'Waste %',
  'height-depth': 'Height/Thickness',
  slope: 'Slope',
  segments: 'Segments',
  'outer-length': 'Outer length',
  'inner-length': 'Inner length',
  'total-length': 'Total length',
  'footprint-area': 'Footprint area',
  'count-perimeter': 'Perimeter (count)',
  'contact-area': 'Contact area',
  volume: 'Volume',
})

export const SUMMARY_COLUMN_CHOICES: readonly PdfTakeoffSummaryColumnId[] = [
  'condition',
  'kind',
  'quantity1',
  'quantity2',
  'quantity3',
  'quantity1-waste',
  'quantity2-waste',
  'quantity3-waste',
  'objects',
  'waste',
  'height-depth',
  'slope',
  'segments',
  'outer-length',
  'inner-length',
  'total-length',
  'footprint-area',
  'count-perimeter',
  'contact-area',
  'volume',
]

export const summaryColumnHeading = (id: PdfTakeoffSummaryColumnId): string => BUILTIN_HEADINGS[id]

const DEFAULT_WIDTHS: Readonly<Record<PdfTakeoffSummaryColumnId, number>> = Object.freeze({
  condition: 220,
  kind: 90,
  quantity1: 130,
  quantity2: 130,
  quantity3: 130,
  'quantity1-waste': 150,
  'quantity2-waste': 150,
  'quantity3-waste': 150,
  objects: 80,
  waste: 80,
  'height-depth': 110,
  slope: 80,
  segments: 80,
  'outer-length': 110,
  'inner-length': 110,
  'total-length': 110,
  'footprint-area': 120,
  'count-perimeter': 120,
  'contact-area': 120,
  volume: 110,
})

/** The segments of a condition's Linear objects (the Summary's Segments column); null for other kinds. */
const segmentTotal = (objects: readonly TakeoffObjectQuantities[]): number | null => {
  let total: number | null = null
  for (const { markup } of objects)
    if (markup.kind === 'measure-polylength')
      total = (total ?? 0) + Math.max(0, markup.geometry.points.length - 1)
  return total
}

/** The loop length columns (A6) and the loop length each sums. */
const LOOP_COLUMNS = {
  'outer-length': 'outerMm',
  'inner-length': 'innerMm',
  'total-length': 'totalMm',
} as const
type LoopColumn = keyof typeof LOOP_COLUMNS
const isLoopColumn = (id: string): id is LoopColumn => Object.hasOwn(LOOP_COLUMNS, id)

/**
 * The sum of one loop length over a condition's area and perimeter objects (real mm, A6), or null
 * when none has loops (other kinds, no scale). `objects` multiplied (`multipliedObject`).
 */
const loopTotal = (
  objects: readonly TakeoffObjectQuantities[],
  column: LoopColumn,
): number | null => {
  let total: number | null = null
  for (const { loops } of objects) if (loops) total = (total ?? 0) + loops[LOOP_COLUMNS[column]]
  return total
}

/** The extra quantity columns, the value each sums and how it is written. */
const EXTRA_COLUMNS = {
  'footprint-area': { key: 'footprintAreaMm2', quantity: 'area' },
  'count-perimeter': { key: 'footprintPerimeterMm', quantity: 'length' },
  'contact-area': { key: 'contactAreaMm2', quantity: 'area' },
  volume: { key: 'volumeMm3', quantity: 'volume' },
} as const satisfies Record<
  string,
  { key: keyof TakeoffExtraQuantities; quantity: PdfMeasureQuantityKind }
>
type ExtraColumn = keyof typeof EXTRA_COLUMNS

/** The sum of one extra quantity over objects, or null when none has it (`objects` multiplied). */
const extraTotal = (
  objects: readonly TakeoffObjectQuantities[],
  column: ExtraColumn,
): number | null => {
  let total: number | null = null
  for (const { extras } of objects) {
    const value = extras?.[EXTRA_COLUMNS[column].key]
    if (value !== undefined) total = (total ?? 0) + value
  }
  return total
}

/** A column of one formula of the list (WB48): not saved in the setup, so no view needs it. */
const FORMULA_COLUMN = 'custom:formula:'
const formulaOfColumn = (id: string): string | null =>
  id.startsWith(FORMULA_COLUMN) ? id.slice(FORMULA_COLUMN.length) : null

/**
 * A column per formula field a condition adds; the presets have columns of their own.
 */
function formulaColumnsOf(records: PdfDocument['records']): SummaryColumn[] {
  const names = new Set(
    conditionsOf(records).flatMap((type) =>
      conditionFormulaFields(type, records).flatMap((formula) =>
        formula.preset ? [] : [formula.name],
      ),
    ),
  )
  return [...names].map((name) => ({
    id: `${FORMULA_COLUMN}${name}` as PdfTakeoffSummaryColumnKey,
    header: name,
    width: 120,
    field: builtinField('volume'),
    editable: false,
  }))
}

const formulaTotal = (objects: readonly TakeoffObjectQuantities[], name: string): number | null => {
  let total: number | null = null
  for (const { extras } of objects) {
    const value = extras?.formulas?.[name]
    if (value !== undefined) total = (total ?? 0) + value
  }
  return total
}

/** A formula's total as the column shows it; a plain number where it is no quantity. */
const formulaCell = (
  total: number,
  quantity: PdfFormulaQuantity | undefined,
  format: PdfMeasureFormat | null,
): SummaryQuantity | null =>
  quantity === 'length' || quantity === 'area' || quantity === 'volume'
    ? format && summaryQuantity(total, quantity, format)
    : { amount: total, unit: '', base: total, quantity: 'count', format }

const QUANTITY_COLUMN: Partial<Record<string, PdfTakeoffQuantityNumber>> = {
  quantity1: 1,
  quantity2: 2,
  quantity3: 3,
}

export const summaryQuantityNumber = (id: string): PdfTakeoffQuantityNumber | undefined =>
  QUANTITY_COLUMN[id]

const WASTE_COLUMN: Partial<Record<string, PdfTakeoffQuantityNumber>> = {
  'quantity1-waste': 1,
  'quantity2-waste': 2,
  'quantity3-waste': 3,
}

/** The quantity number of a with-waste column, or undefined. */
export const summaryWasteNumber = (id: string): PdfTakeoffQuantityNumber | undefined =>
  WASTE_COLUMN[id]

/** The unit a quantity is in, in a format: `ft`, `ft²`, `yd³`, `ea`. */
export function quantityUnit(
  quantity: PdfMeasureQuantityKind,
  format: PdfMeasureFormat | null,
): string {
  if (quantity === 'count') return 'ea'
  if (!format || quantity === 'angle') return ''
  return quantityUnitLabel(quantity === 'wall-area' ? 'wall-area' : quantity, format)
}

const BREAKDOWN_NAMES = {
  page: 'Page',
  layer: 'Layer',
  status: 'Status',
  'zone-set': 'Field',
  column: 'Column',
  field: 'Field',
}

/**
 * The field a breakdown level groups by: a `field` level's. Null for any other level; an old
 * `zone-set` level is no longer read (the upgrade, `upgrade-v74.ts`, rewrites saved ones as field
 * levels, and `setTakeoffSummaryMutation` refuses new ones).
 */
export const breakdownLevelFieldId = (level: PdfTakeoffBreakdown): string | null =>
  level.kind === 'field' ? level.fieldId : null

/**
 * A level's name: "Page", …, a field's ("Field: Phases", TK15) or a custom column's ("Column:
 * Shoring band"; names when `document` has them).
 */
export const breakdownName = (
  level: PdfTakeoffBreakdown,
  document?: Pick<PdfDocument, 'records'>,
): string => {
  if (!document) return BREAKDOWN_NAMES[level.kind]
  if (level.kind === 'column') {
    const column = document.records.markupsList.customColumns.find((c) => c.id === level.columnId)
    return column ? `Column: ${column.name}` : BREAKDOWN_NAMES[level.kind]
  }
  const fieldId = breakdownLevelFieldId(level)
  if (fieldId === null) return BREAKDOWN_NAMES[level.kind]
  const field = breakdownField(document, fieldId)
  return field ? `Field: ${field.name}` : BREAKDOWN_NAMES[level.kind]
}

/**
 * The choice field a field level names: undefined for a field that is not a choice, or one that is
 * gone.
 */
export function breakdownField(
  document: Pick<PdfDocument, 'records'>,
  fieldId: string,
): PdfField | undefined {
  return document.records.fields?.find((field) => field.id === fieldId && field.kind === 'choice')
}

/**
 * The choice fields a breakdown level may group by (F21), those whose "Split rows by this" is on
 * first, each in list order.
 */
export function breakdownFields(document: Pick<PdfDocument, 'records'>): PdfField[] {
  return (document.records.fields ?? [])
    .filter((field) => field.kind === 'choice')
    .sort((a, b) => Number(!a.splitRows) - Number(!b.splitRows) || a.order - b.order)
}

/** One line of a breakdown level: its objects (or their parts) under one label. */
export interface SummaryGroup {
  key: string
  label: string
  rank: number
  objects: ZonedObjectQuantities[]
}

/** A column level's line for parts with no value (a rule's "without a band"). */
export const NO_VALUE = '—'

export { SEAM_ROW_PREFIX } from './seam-parts'

/** The objects that are pieces of a linked item, by its id, in order. */
function seamItemsOf<T extends TakeoffObjectQuantities>(objects: readonly T[]): Map<string, T[]> {
  const items = new Map<string, T[]>()
  for (const object of objects) {
    const itemId = object.markup.seamItemId
    if (!itemId) continue
    const pieces = items.get(itemId)
    if (pieces) pieces.push(object)
    else items.set(itemId, [object])
  }
  return items
}

/** What the pieces of linked items add to a count of objects beyond one each. */
const extraSeamPieces = (objects: readonly TakeoffObjectQuantities[]): number => {
  let extra = 0
  for (const pieces of seamItemsOf(objects).values())
    extra += new Set(pieces.map((piece) => piece.markup.id)).size - 1
  return extra
}

/**
 * The Summary's object facets as a query filter: pages, layers and statuses, and per field named in
 * `filter.zoneIds` only the part of each object with the chosen values of that field (an object
 * with nothing there is left out; fields that are gone match nothing). The query's restriction
 * names the field in `setId` (`restrictObjectToZones` reads a field's id).
 */
function summaryObjectFilter(setup: PdfTakeoffSummarySetup): ObjectFilter {
  const { filter } = setup
  const byField = new Map<string, Set<string | null>>()
  for (const ref of filter.zoneIds) {
    let names = byField.get(ref.fieldId)
    if (!names) byField.set(ref.fieldId, (names = new Set()))
    names.add(ref.name)
  }
  const zones: ZoneRestriction[] = [...byField].map(([setId, names]) => ({ setId, names }))
  return {
    pageIds: filter.pageIds,
    layerIds: filter.layerIds,
    statusIds: filter.statusIds,
    ...(zones.length ? { zones } : {}),
  }
}

const entriesCache = new WeakMap<PdfDocument, Map<string, MarkupsListEntry>>()
/** Every list entry of `document` by markup id (memoized per document object). */
export function entriesById(document: PdfDocument): Map<string, MarkupsListEntry> {
  let map = entriesCache.get(document)
  if (!map) {
    map = new Map(markupsListEntriesInDocument(document).map((entry) => [entry.markup.id, entry]))
    entriesCache.set(document, map)
  }
  return map
}

/**
 * The sum of a number or formula custom column over objects: null for none, and for text, choice
 * and rule columns. A zone part adds only its portions of the markup (`customPortionNumber`), so a
 * markup split over zones is not counted whole in each. An object not yet split by a field the
 * column reads (`columnFieldIds`) is split by it first, as the column level and the list's parts
 * are, so a formula reading a zone's value totals its parts rather than nothing.
 */
export function customColumnSum(
  document: PdfDocument,
  column: PdfCustomColumn | undefined,
  objects: readonly ZonedObjectQuantities[],
): number | null {
  if (!column || (column.kind !== 'number' && column.kind !== 'formula')) return null
  const entries = entriesById(document)
  const columns = document.records.markupsList.customColumns
  const fieldIds = columnFieldIds(column, columns, formulaFieldsOf(document.records))
  const parts = fieldIds.length
    ? objects.flatMap((object) => {
        let pieces: ZonedObjectQuantities[] = [object]
        for (const fieldId of fieldIds)
          pieces = pieces.flatMap((piece) =>
            piece.fieldClip?.some((restriction) => restriction.fieldId === fieldId)
              ? [piece]
              : splitObjectByField(document, piece, fieldId).map((part) => part.object),
          )
        return pieces
      })
    : objects
  let sum: number | null = null
  for (const object of parts) {
    const entry = entryOfObject(entries.get(object.markup.id), object.markup)
    if (!entry) continue
    // Each piece's number counts its Repeat and copies (F18, F11), as its quantities do.
    const factor = (portion?: ZonePortion) => {
      const multiplier = portionsMultiplier(
        document,
        object.markup,
        portion ? [portion] : undefined,
      )
      return multiplier ? multiplierFactor(multiplier) : 1
    }
    const values = object.portions
      ? object.portions.map((portion) => {
          const value = customPortionNumber(entry, column, columns, portion)
          return value === undefined ? undefined : value * factor(portion)
        })
      : [entry.custom[column.id]?.number].map((value) =>
          value === undefined ? undefined : value * factor(),
        )
    for (const value of values) if (value !== undefined) sum = (sum ?? 0) + value
  }
  return sum
}

interface Totals {
  /** Per quantity column with a value: the sum. */
  cells: Partial<
    Record<
      PdfTakeoffQuantityNumber,
      {
        value: number
        /** With each object's waste. */
        wasteValue: number
        unit: string
        quantity: PdfMeasureQuantityKind
        format: PdfMeasureFormat | null
      }
    >
  >
  objectCount: number
  uncalibrated: number
  /** The Repeat and copies factors other than 1 that multiplied some object (F18), ascending. */
  repeats: readonly number[]
}

function totalsOf(
  sheets: SheetQuery,
  type: PdfCondition,
  objects: readonly TakeoffObjectQuantities[],
): Totals {
  const totals = sheets.sum(type.id, objects)
  const cells: Totals['cells'] = {}
  if (!totals) return { cells, objectCount: 0, uncalibrated: 0, repeats: [] }
  // The sum's own columns: a Height given by a level has its Wall area and Volume (PLV21).
  for (const quantity of Object.values(totals.quantities).map((total) => total.def)) {
    const total = totals.quantities[quantity.number]
    if (!total || total.value === null) continue
    const unit = quantityUnit(quantity.quantity, totals.format)
    cells[quantity.number] = {
      value: total.value,
      wasteValue: total.withWaste ?? total.value,
      unit,
      quantity: quantity.quantity,
      format: totals.format,
    }
  }
  return {
    cells,
    objectCount: totals.objectCount,
    uncalibrated: totals.uncalibrated,
    repeats: totals.repeats,
  }
}

/** One grand or folder total line per unit, summed in mm across conditions of one unit. */
interface UnitTotal {
  key: string
  /** A with-waste total: written in the first with-waste column. */
  waste: boolean
  label: string
  quantity: PdfMeasureQuantityKind
  format: PdfMeasureFormat | null
  unit: string
  value: number
  markupIds: string[]
}

/**
 * Adds a condition's totals per unit; with `wasteNumbers` (the quantity numbers whose with-waste
 * column is shown) their with-waste sums too, as their own lines.
 */
function addUnitTotals(
  into: Map<string, UnitTotal>,
  totals: Totals,
  markupIds: readonly string[],
  wasteNumbers: ReadonlySet<PdfTakeoffQuantityNumber> = new Set(),
) {
  const add = (waste: boolean, cell: NonNullable<Totals['cells'][1]>, value: number) => {
    // Wall areas add to the areas of their unit.
    const quantity = cell.quantity === 'wall-area' ? 'area' : cell.quantity
    const key = `${quantity}:${cell.unit}${waste ? ':waste' : ''}`
    const existing = into.get(key)
    if (existing) {
      existing.value += value
      for (const id of markupIds) if (!existing.markupIds.includes(id)) existing.markupIds.push(id)
      return
    }
    const label = UNIT_TOTAL_LABELS[quantity] ?? 'Quantity'
    into.set(key, {
      key,
      waste,
      label: waste ? `${label} + waste` : label,
      quantity,
      format: cell.format,
      unit: cell.unit,
      value,
      markupIds: [...markupIds],
    })
  }
  for (const [number, cell] of Object.entries(totals.cells)) {
    if (!cell) continue
    add(false, cell, cell.value)
    if (wasteNumbers.has(Number(number) as PdfTakeoffQuantityNumber))
      add(true, cell, cell.wasteValue)
  }
}

const UNIT_TOTAL_LABELS: Partial<Record<PdfMeasureQuantityKind, string>> = {
  length: 'Length',
  area: 'Area',
  volume: 'Volume',
  count: 'Count',
}

const isSummaryQuantity = (value: unknown): value is SummaryQuantity =>
  typeof value === 'object' &&
  value !== null &&
  typeof (value as SummaryQuantity).base === 'number' &&
  typeof (value as SummaryQuantity).amount === 'number'

/** A Summary quantity as it is written: a count as is, a measure or slope in its format. */
export function summaryQuantityText(value: SummaryQuantity): string {
  if (value.text !== undefined) return value.text
  if (value.quantity === 'count') return String(value.base)
  if (!value.format) return ''
  return value.quantity === 'slope'
    ? formatMeasureSlope(value.base, value.format)
    : formatMeasureQuantity(value.base, value.quantity, value.format)
}

/** A sum as a `SummaryQuantity`, its amount in the unit of `format` (`quantityUnit`). */
function summaryQuantity(
  base: number,
  quantity: PdfMeasureQuantityKind,
  format: PdfMeasureFormat | null,
  unit = quantityUnit(quantity, format),
): SummaryQuantity {
  return {
    amount: quantity === 'count' || !format ? base : measureQuantityInUnit(base, quantity, format),
    unit,
    base,
    quantity,
    format,
  }
}

const quantityTextOf = (value: unknown) =>
  isSummaryQuantity(value) ? summaryQuantityText(value) : ''

/**
 * Quantities, lengths, areas and volumes: written in the measure format, copied and exported as
 * the amount and its unit (the CSV's plain numbers of the quantity columns). Read-only.
 */
const QUANTITY_FIELD: GridField = {
  type: 'amount',
  align: 'end',
  format: quantityTextOf,
  seed: quantityTextOf,
  parse: () => ({ ok: false, reason: 'read-only' }),
  aggregate: 'none',
  clip: (value) =>
    isSummaryQuantity(value) && quantityTextOf(value)
      ? [
          { text: String(value.amount), number: value.amount, format: 'number' },
          { text: value.unit },
        ]
      : [{ text: '' }, { text: '' }],
  isUnit: () => false,
}

/** A slope, in the format's slope notation; copied as its text. */
const SLOPE_FIELD: GridField = {
  ...textField(),
  align: 'end',
  format: quantityTextOf,
  seed: quantityTextOf,
  clip: (value) => [{ text: quantityTextOf(value) }],
}

/** Objects and segments: whole numbers, written without grouping. */
const COUNT_FIELD: GridField = {
  ...numberField(0, DEFAULT_FORMAT, 'none'),
  format: (value) => (typeof value === 'number' ? String(value) : ''),
}

/** A condition's waste percentage (10 is 10%). */
const WASTE_FIELD: GridField = {
  ...numberField(2, DEFAULT_FORMAT, 'none'),
  format: (value) => (typeof value === 'number' ? formatWaste(value) : ''),
}

/** A number or formula custom column's sum, in the column's decimals. */
const customNumberField = (decimals: number | undefined): GridField => ({
  ...numberField(decimals ?? 6, DEFAULT_FORMAT, 'none'),
  format: (value) => (typeof value === 'number' ? formatCustomNumber(value, decimals) : ''),
})

const builtinField = (id: PdfTakeoffSummaryColumnId): GridField => {
  if (id === 'condition' || id === 'kind') return textField()
  if (id === 'objects' || id === 'segments') return COUNT_FIELD
  if (id === 'waste') return WASTE_FIELD
  if (id === 'slope') return SLOPE_FIELD
  return QUANTITY_FIELD
}

/** A Summary column by its key, with its default width and field; null for a custom column that is gone. */
function summaryColumnOf(
  customColumns: readonly PdfCustomColumn[],
  id: PdfTakeoffSummaryColumnKey,
): SummaryColumn | null {
  if (isBuiltinSummaryColumn(id))
    return {
      id,
      header: BUILTIN_HEADINGS[id],
      width: DEFAULT_WIDTHS[id],
      field: builtinField(id),
      editable: false,
    }
  const custom = customColumnOfKey(customColumns, id)
  if (!custom) return null
  const info = customColumnInfo(custom)
  const field =
    custom.kind === 'number' || custom.kind === 'formula'
      ? customNumberField(custom.decimals)
      : { ...textField(), align: info.align === 'right' ? ('end' as const) : ('start' as const) }
  return { id, header: info.heading, width: CUSTOM_WIDTH, field, editable: false }
}

const CUSTOM_WIDTH = 120

/**
 * The Summary of every page of `sheets` with `setup`, as the tab and the CSV show it; `document`
 * (the view) gives the setup (conditions, folders, columns, zone sets) and reads each object's
 * own records (Repeat, edges, custom values).
 */
export function summaryTable(
  sheets: SheetQuery,
  document: PdfDocument,
  setup: PdfTakeoffSummarySetup = document.records.takeoffSummary,
  options: SummaryTableOptions = {},
): SummaryTable {
  const expanded = options.expanded ?? new Set<string>()
  const customColumns = document.records.markupsList.customColumns
  const records = document.records
  const columns = [
    ...setup.columns.flatMap((column) => summaryColumnOf(customColumns, column.id) ?? []),
    ...formulaColumnsOf(records),
  ]

  const objectFilter = summaryObjectFilter(setup)
  const allowedFolders =
    setup.filter.folderIds.length > 0
      ? new Set(
          setup.filter.folderIds.flatMap((id) => [
            ...takeoffFolderSubtree(records.takeoffFolders, id),
          ]),
        )
      : null
  const conditionPasses = (type: PdfCondition) =>
    (!setup.filter.conditionIds.length || setup.filter.conditionIds.includes(type.id)) &&
    (!allowedFolders || (type.folderId !== undefined && allowedFolders.has(type.folderId)))
  const objectsCache = new Map<string, ZonedObjectQuantities[]>()
  const objectsOf = (type: PdfCondition): ZonedObjectQuantities[] => {
    const cached = objectsCache.get(type.id)
    if (cached) return cached
    const objects = sheets.objects({ ...objectFilter, typeIds: [type.id] })
    objectsCache.set(type.id, objects)
    return objects
  }

  // Column headings with the unit when every shown condition agrees ("Length (ft)").
  const shownConditions: PdfCondition[] = []
  const collect = (parentId: string | null) => {
    for (const child of takeoffChildren(records, parentId))
      if (child.kind === 'folder') collect(child.id)
      else if (conditionPasses(child.type)) shownConditions.push(child.type)
  }
  collect(null)
  const headingOf = (column: SummaryColumn): string => {
    const wasteNumber = summaryWasteNumber(column.id)
    const number = summaryQuantityNumber(column.id) ?? wasteNumber
    if (!number) return column.header
    const labels = new Set<string>()
    for (const type of shownConditions) {
      const def = conditionTypeQuantityDef(withLevelColumns({ records }, type), number)
      if (!def) continue
      const objects = objectsOf(type)
      const totals = totalsOf(sheets, type, objects)
      const cell = totals.cells[number]
      labels.add(
        `${def.label}${wasteNumber ? ' + waste' : ''}${cell?.unit ? ` (${cell.unit})` : ''}`,
      )
    }
    return labels.size === 1 ? [...labels][0] : column.header
  }
  for (const [at, column] of columns.entries())
    columns[at] = { ...column, header: headingOf(column) }
  const shown = new Set<string>(columns.map((column) => column.id))
  const extraColumns = [
    ...SUMMARY_COLUMN_CHOICES,
    ...customColumns.map((column) => customColumnKey(column.id)),
  ].flatMap((id) => (shown.has(id) ? [] : (summaryColumnOf(customColumns, id) ?? [])))

  const rows: SummaryRow[] = []
  const expandKeys: string[] = []
  const grand = new Map<string, UnitTotal>()
  // The quantity numbers whose with-waste column is shown: their totals get with-waste lines too.
  const wasteNumbers = new Set(columns.flatMap((column) => summaryWasteNumber(column.id) ?? []))

  // Loop lengths and extra quantities count Repeat and copies as the quantities do.
  const multipliedCache = new WeakMap<
    readonly TakeoffObjectQuantities[],
    TakeoffObjectQuantities[]
  >()
  const multiplied = (objects: readonly TakeoffObjectQuantities[]) => {
    let out = multipliedCache.get(objects)
    if (!out) {
      out = objects.map((object) => multipliedObject(document, object))
      multipliedCache.set(objects, out)
    }
    return out
  }

  /** A condition's or a breakdown line's values by column id, and the tooltips of its quantities. */
  const conditionValues = (
    type: PdfCondition,
    label: string,
    objects: readonly TakeoffObjectQuantities[],
    totals: Totals,
    full: boolean,
  ): { values: Record<string, unknown>; marks?: Record<string, GridCellMark> } => {
    const values: Record<string, unknown> = {}
    const marks: Record<string, GridCellMark> = {}
    const formatOf = () => objects.find((object) => object.format)?.format ?? null
    const q = conditionSizes(type, document.records)
    for (const [index, column] of columns.entries()) {
      const set = (value: unknown) => {
        if (value !== null && value !== undefined) values[column.id] = value
      }
      const wasteNumber = summaryWasteNumber(column.id)
      const number = summaryQuantityNumber(column.id) ?? wasteNumber
      if (number) {
        const total = totals.cells[number]
        if (total)
          set(
            summaryQuantity(
              wasteNumber ? total.wasteValue : total.value,
              total.quantity,
              total.format,
              total.unit,
            ),
          )
        let title = ''
        if (
          index !== 0 &&
          totals.uncalibrated &&
          conditionTypeQuantityDef(withLevelColumns({ records }, type), number)?.quantity !==
            'count'
        )
          title = `${totals.uncalibrated} ${totals.uncalibrated === 1 ? 'object' : 'objects'} on pages without a scale`
        if (index !== 0 && totals.repeats.length) {
          const note = `Counted ${totals.repeats.map(repeatText).join(', ')} (Repeat and copies)`
          title = title ? `${title}; ${note}` : note
        }
        if (title) marks[column.id] = { kind: 'title', title }
        continue
      }
      const formula = formulaOfColumn(column.id)
      if (formula) {
        const total = formulaTotal(multiplied(objects), formula)
        const quantity = conditionFormulaFields(type, document.records).find(
          (entry) => entry.name === formula,
        )?.quantity
        const format = formatOf()
        if (total !== null) set(formulaCell(total, quantity, format))
        continue
      }
      if (!isBuiltinSummaryColumn(column.id)) {
        set(customColumnSum(document, customColumnOfKey(customColumns, column.id), objects))
        continue
      }
      switch (column.id) {
        case 'condition':
          set(label)
          break
        case 'kind':
          if (full) set(CONDITION_KIND_NAMES[conditionKindOf(type.kind)])
          break
        case 'objects':
          set(totals.objectCount - extraSeamPieces(objects))
          break
        case 'segments':
          set(segmentTotal(objects))
          break
        case 'outer-length':
        case 'inner-length':
        case 'total-length': {
          const total = loopTotal(multiplied(objects), column.id)
          const format = formatOf()
          if (total !== null && format) set(summaryQuantity(total, 'length', format))
          break
        }
        case 'footprint-area':
        case 'count-perimeter':
        case 'contact-area':
        case 'volume': {
          const total = extraTotal(multiplied(objects), column.id)
          const format = formatOf()
          if (total !== null && format)
            set(summaryQuantity(total, EXTRA_COLUMNS[column.id].quantity, format))
          break
        }
        case 'waste':
          if (full && q.wastePercent) set(q.wastePercent)
          break
        case 'height-depth': {
          // An area's Depth first: its Height is a clear height, not a size.
          const mm = type.kind === 'measure-area' ? q.depthMm : (q.heightMm ?? q.depthMm)
          const format = formatOf()
          if (full && mm && format) set(summaryQuantity(mm, 'length', format))
          break
        }
        case 'slope': {
          const format = formatOf()
          if (full && q.slopeRad && format)
            set({
              amount: q.slopeRad,
              unit: '',
              base: q.slopeRad,
              quantity: 'slope',
              format,
            } satisfies SummaryQuantity)
          break
        }
      }
    }
    return Object.keys(marks).length ? { values, marks } : { values }
  }

  /**
   * A child row of one value under a label (a By edge tag row, an allowance): the value in the
   * first quantity column, the label in the first column ("label: value" without a quantity column
   * after it).
   */
  const labelledRow = (
    id: string,
    depth: number,
    label: string,
    value: SummaryQuantity | null,
    markupIds: readonly string[],
  ): SummaryRow => {
    const at = columns.findIndex((column) => summaryQuantityNumber(column.id))
    const text = value ? summaryQuantityText(value) : ''
    return {
      id,
      kind: 'child',
      depth,
      label: at < 1 ? `${label}: ${text}` : label,
      values: at >= 0 && value ? { [columns[at].id]: value } : {},
      markupIds,
    }
  }

  /** A condition's By edge tag rows (ET9): one per tag with a length, then the untagged edges. */
  const edgeTagRows = (
    type: PdfCondition,
    objects: readonly ZonedObjectQuantities[],
    depth: number,
  ): SummaryRow[] => {
    if (!hasTaggableEdges(type.kind)) return []
    const lengths = conditionEdgeLengths(document, objects)
    if (!lengths) return []
    const tags = edgeTagLengths(document, lengths.lengths)
    if (!tags.length) return []
    const format = objects.find((object) => object.format)?.format ?? null
    const row = (key: string, label: string, mm: number, ids: readonly string[]): SummaryRow =>
      labelledRow(
        `edge-tag:${type.id}:${key}`,
        depth,
        label,
        format ? summaryQuantity(mm, 'length', format) : null,
        ids,
      )
    const out = tags.map((tag) =>
      row(
        `${tag.setId}:${tag.value}`,
        `${EDGE_TAG_ROW_PREFIX}${tag.setName} · ${tag.value}`,
        tag.lengthMm,
        lengths.markupIds.get(`${tag.setId}\n${categoryKey(tag.value)}`) ?? [],
      ),
    )
    if (lengths.lengths.untaggedMm > 0)
      out.push(
        row(
          'untagged',
          `${EDGE_TAG_ROW_PREFIX}${UNTAGGED_EDGES_LABEL}`,
          lengths.lengths.untaggedMm,
          lengths.untaggedIds,
        ),
      )
    return out
  }

  /**
   * A count condition's By mark rows: one per point mark, no mark last, when its points carry two
   * or more. Not under a zone filter (a part's points are not told apart).
   */
  const markRows = (
    type: PdfCondition,
    objects: readonly ZonedObjectQuantities[],
    depth: number,
  ): SummaryRow[] => {
    if (conditionKindOf(type.kind) !== 'count') return []
    if (objects.some((object) => object.zone || object.portions)) return []
    const lines = countMarkLines(multiplied(objects))
    if (lines.length < 2) return []
    return lines.map((line) =>
      labelledRow(
        `mark:${type.id}:${line.mark}`,
        depth,
        `${MARK_ROW_PREFIX}${line.mark || NO_MARK_LABEL}`,
        summaryQuantity(line.count, 'count', null),
        line.markupIds,
      ),
    )
  }

  /** A condition's linked items: one row each, its pieces under it when opened. */
  const seamRows = (
    type: PdfCondition,
    objects: readonly TakeoffObjectQuantities[],
    depth: number,
  ): SummaryRow[] => {
    const out: SummaryRow[] = []
    for (const [itemId, pieces] of seamItemsOf(objects)) {
      const key = `seam:${type.id}:${itemId}`
      const pageLabel = (pageId: string) =>
        document.pages.find((page) => page.id === pageId)?.label ?? pageId
      const pages = [...new Set(pieces.map((piece) => piece.markup.pageId))]
      const label = `${SEAM_ROW_PREFIX}${pages.map(pageLabel).join(' + ')}`
      const open = expanded.has(key)
      expandKeys.push(key)
      out.push({
        id: `summary:${key}`,
        kind: 'child',
        depth,
        ...conditionValues(type, label, pieces, totalsOf(sheets, type, pieces), false),
        markupIds: [...new Set(pieces.map((piece) => piece.markup.id))],
        expandKey: key,
        expandable: true,
        expanded: open,
      })
      if (!open) continue
      // One row per markup: a count's item pieces are one piece of the item here.
      const byMarkup = new Map<string, TakeoffObjectQuantities[]>()
      for (const piece of pieces)
        byMarkup.set(piece.markup.id, [...(byMarkup.get(piece.markup.id) ?? []), piece])
      for (const [markupId, held] of byMarkup)
        out.push({
          id: `summary:${key}:${markupId}`,
          kind: 'child',
          depth: depth + 1,
          ...conditionValues(
            type,
            pageLabel(held[0].markup.pageId),
            held,
            totalsOf(sheets, type, held),
            false,
          ),
          markupIds: [markupId],
        })
    }
    return out
  }

  const breakdownRows = (
    type: PdfCondition,
    objects: readonly TakeoffObjectQuantities[],
    levels: readonly PdfTakeoffBreakdown[],
    path: string,
    depth: number,
  ) => {
    const [level, ...rest] = levels
    if (!level) return
    for (const group of sheets.split(level, objects)) {
      const key = `${path}/${level.kind}:${group.key}`
      const totals = totalsOf(sheets, type, group.objects)
      const ids = [...new Set(group.objects.map((object) => object.markup.id))]
      const expandable = rest.length > 0
      const open = expandable && expanded.has(key)
      if (expandable) expandKeys.push(key)
      rows.push({
        id: `summary:${key}`,
        kind: 'child',
        depth,
        ...conditionValues(type, group.label, group.objects, totals, false),
        markupIds: ids,
        ...(expandable ? { expandKey: key, expandable: true, expanded: open } : {}),
      })
      if (open) breakdownRows(type, group.objects, rest, key, depth + 1)
    }
  }

  // Conditions among their siblings: panel order, or the setup's sort.
  const sortSiblings = (children: TakeoffSibling[]): TakeoffSibling[] => {
    const sort = setup.sort
    if (!sort) return children
    const sign = sort.direction === 'descending' ? -1 : 1
    const key = (type: PdfCondition): number | string | null => {
      const number = summaryQuantityNumber(sort.columnId)
      if (number) return totalsOf(sheets, type, objectsOf(type)).cells[number]?.value ?? null
      const wasteNumber = summaryWasteNumber(sort.columnId)
      if (wasteNumber)
        return totalsOf(sheets, type, objectsOf(type)).cells[wasteNumber]?.wasteValue ?? null
      if (sort.columnId === 'condition') return type.name
      if (sort.columnId === 'kind') return CONDITION_KIND_NAMES[conditionKindOf(type.kind)]
      if (sort.columnId === 'objects') return objectsOf(type).length
      if (sort.columnId === 'segments') return segmentTotal(objectsOf(type))
      if (isLoopColumn(sort.columnId)) return loopTotal(multiplied(objectsOf(type)), sort.columnId)
      if (sort.columnId === 'waste')
        return conditionSizes(type, document.records).wastePercent ?? null
      if (sort.columnId === 'height-depth')
        return type.kind === 'measure-area'
          ? (conditionSizes(type, document.records).depthMm ?? null)
          : (conditionSizes(type, document.records).heightMm ??
              conditionSizes(type, document.records).depthMm ??
              null)
      if (sort.columnId === 'slope') return type.quantities.slopeRad ?? null
      return null
    }
    const folders = children.filter((child) => child.kind === 'folder')
    const conditions = children.filter((child) => child.kind === 'condition')
    const keyed = conditions.map((child) => ({ child, key: key(child.type) }))
    keyed.sort((a, b) => {
      if (a.key === null || b.key === null) return a.key === b.key ? 0 : a.key === null ? 1 : -1
      const order =
        typeof a.key === 'number' && typeof b.key === 'number'
          ? a.key - b.key
          : naturalCollator.compare(String(a.key), String(b.key))
      return sign * order
    })
    return [...folders, ...keyed.map((entry) => entry.child)]
  }

  /** A subtotal (a folder's footer) or total line of one unit, its sum in the first quantity column of its kind. */
  const totalRow = (
    kind: 'group-footer' | 'grand-total',
    id: string,
    prefix: string,
    total: UnitTotal,
    depth: number,
    groupKey?: string,
  ): SummaryRow => {
    const value = summaryQuantity(total.value, total.quantity, total.format, total.unit)
    const firstQuantity = columns.findIndex((column) =>
      total.waste ? summaryWasteNumber(column.id) : summaryQuantityNumber(column.id),
    )
    const label = `${prefix} ${total.label.toLowerCase()}${total.unit ? ` (${total.unit})` : ''}`
    return {
      id,
      kind,
      depth,
      ...(groupKey ? { groupKey } : {}),
      // Without a quantity column the value follows the label.
      label: firstQuantity < 1 ? `${label}: ${summaryQuantityText(value)}` : label,
      values: firstQuantity >= 0 ? { [columns[firstQuantity].id]: value } : {},
      ...(total.waste ? { totalWaste: true } : {}),
      markupIds: total.markupIds,
    }
  }

  /** Rows of the children of `parentId`; returns whether any condition row was written. */
  const walk = (parentId: string | null, depth: number, sums: Map<string, UnitTotal>): boolean => {
    let wrote = false
    for (const child of sortSiblings(takeoffChildren(records, parentId))) {
      if (child.kind === 'folder') {
        const at = rows.length
        const folderSums = new Map<string, UnitTotal>()
        const groupKey = `folder:${child.id}`
        rows.push({
          id: groupKey,
          kind: 'group-header',
          depth,
          label: shownFamilyName(child.folder, options.familyNames ?? NO_FAMILY_NAMES),
          groupKey,
          values: {},
          markupIds: [],
        })
        const any = walk(child.id, depth + 1, folderSums)
        if (!any) {
          rows.splice(at)
          continue
        }
        wrote = true
        const folderIds = new Set<string>()
        for (const total of folderSums.values()) {
          rows.push(
            totalRow(
              'group-footer',
              `subtotal:${child.id}:${total.key}`,
              'Subtotal',
              total,
              depth + 1,
              groupKey,
            ),
          )
          for (const id of total.markupIds) folderIds.add(id)
          const existing = sums.get(total.key)
          if (existing) {
            existing.value += total.value
            for (const id of total.markupIds)
              if (!existing.markupIds.includes(id)) existing.markupIds.push(id)
          } else sums.set(total.key, { ...total, markupIds: [...total.markupIds] })
        }
        rows[at] = { ...rows[at], markupIds: [...folderIds] }
        continue
      }
      const type = child.type
      if (!conditionPasses(type)) continue
      wrote = true
      const objects = objectsOf(type)
      const totals = totalsOf(sheets, type, objects)
      const ids = [...new Set(objects.map((object) => object.markup.id))]
      const key = `condition:${type.id}`
      const edgeRows = edgeTagRows(type, objects, depth + 1)
      const byMarkRows = markRows(type, objects, depth + 1)
      const linked = seamItemsOf(objects).size > 0
      const expandable =
        (setup.breakdown.length > 0 && objects.length > 0) ||
        edgeRows.length > 0 ||
        byMarkRows.length > 0 ||
        linked
      const open = expandable && expanded.has(key)
      if (expandable) expandKeys.push(key)
      rows.push({
        id: key,
        kind: 'line',
        depth,
        ...conditionValues(type, type.name, objects, totals, true),
        conditionId: type.id,
        markupIds: ids,
        ...(objects.length === 0 ? { dimmed: true } : {}),
        ...(expandable ? { expandKey: key, expandable: true, expanded: open } : {}),
      })
      if (open) breakdownRows(type, objects, setup.breakdown, key, depth + 1)
      if (open && linked) rows.push(...seamRows(type, objects, depth + 1))
      if (open) rows.push(...edgeRows)
      if (open) rows.push(...byMarkRows)
      for (const allowance of options.allowances?.get(type.id) ?? [])
        rows.push(
          labelledRow(
            `allowance:${type.id}:${allowance.itemId}`,
            depth + 1,
            `Allowance: ${allowance.title}`,
            {
              amount: allowance.value,
              unit: allowance.unit,
              base: allowance.value,
              quantity: 'count',
              format: null,
              text: allowance.text,
            },
            [],
          ),
        )
      addUnitTotals(sums, totals, ids, wasteNumbers)
    }
    return wrote
  }
  walk(null, 0, grand)
  for (const total of [...grand.values()].sort((a, b) => a.key.localeCompare(b.key)))
    rows.push(totalRow('grand-total', `total:${total.key}`, 'Total', total, 0))
  return {
    columns,
    extraColumns,
    rows,
    expandKeys,
    conditionCount: conditionsOf(records).length,
  }
}

/**
 * A row's cells as the grid draws them, in the order of the shown columns: a header's, footer's,
 * total's or labelled child's label in the first, each value through its column's field.
 */
export function summaryCellTexts(table: Pick<SummaryTable, 'columns'>, row: GridRow): string[] {
  return table.columns.map((column, index) =>
    index === 0 && row.kind !== 'line' && row.label
      ? row.label
      : column.field.format(row.values[column.id]),
  )
}

/**
 * The rows a selection marks: the condition, breakdown and By edge tag rows holding a selected
 * object (as the panel and canvas select them).
 */
export function summarySelectedRowIds(
  table: Pick<SummaryTable, 'rows'>,
  selectedIds: readonly string[],
): string[] {
  if (!selectedIds.length) return []
  const selected = new Set(selectedIds)
  return table.rows.flatMap((row) =>
    isSummarySelectable(row) && row.markupIds.some((id) => selected.has(id)) ? [row.id] : [],
  )
}

/** Whether a click on the row selects its objects: a condition, breakdown or By edge tag row. */
export const isSummarySelectable = (row: SummaryRow): boolean =>
  (row.kind === 'line' || row.kind === 'child') && row.markupIds.length > 0

/** The label prefix of a By edge tag row (ET9): "Edge: Edge type · Glazing system". */
export const EDGE_TAG_ROW_PREFIX = 'Edge: '
/** The By edge tag row of the edges with no tag. */
export const UNTAGGED_EDGES_LABEL = 'Untagged'

/**
 * The edge lengths of a condition's objects (`objectEdgeLengths` summed) with the markups holding
 * each tag (key: set id, a line break and the value's `categoryKey`) and the untagged edges.
 */
function conditionEdgeLengths(
  document: PdfDocument,
  objects: readonly ZonedObjectQuantities[],
): { lengths: PdfEdgeLengths; markupIds: Map<string, string[]>; untaggedIds: string[] } | null {
  let lengths: PdfEdgeLengths | null = null
  const markupIds = new Map<string, string[]>()
  const untaggedIds: string[] = []
  const add = (list: string[], id: string) => {
    if (!list.includes(id)) list.push(id)
  }
  for (const object of objects) {
    const own = objectEdgeLengths(document, object)
    if (!own) continue
    lengths = lengths ? addEdgeLengths(lengths, own) : own
    const id = object.markup.id
    if (own.untaggedMm > 0) add(untaggedIds, id)
    for (const [setId, entry] of Object.entries(own.bySet))
      for (const [name, length] of Object.entries(entry.values)) {
        if (!(length > 0)) continue
        const key = `${setId}\n${categoryKey(name)}`
        let list = markupIds.get(key)
        if (!list) markupIds.set(key, (list = []))
        add(list, id)
      }
  }
  return lengths ? { lengths, markupIds, untaggedIds } : null
}

/** A custom column key's id, for the column picker. */
export const summaryCustomColumnId = (key: string): string | null => customColumnIdOf(key)

/**
 * The Summary as CSV through the grid's writer (`gridCsv`): the shown columns as the tab shows them
 * (every row, expanded or not as shown), then per shown quantity column a plain number and its unit
 * (`Quantity 1 (number)`, `Quantity 1 (unit)`). No byte order mark (the download adds it).
 */
export function summaryCsv(table: Pick<SummaryTable, 'columns' | 'rows'>): string {
  return gridCsv(table.rows, table.columns, {
    plainNumbers: (column) => !!(summaryQuantityNumber(column.id) ?? summaryWasteNumber(column.id)),
  })
}

/** `<name> takeoff summary.csv`, without the characters a file name cannot hold. */
export const summaryCsvFileName = (documentName: string): string =>
  `${documentName.replace(/[\\/:*?"<>|]/g, '-').trim() || 'PDF'} takeoff summary.csv`
