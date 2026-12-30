/**
 * An element tab on the shared grid: pure. Rows and the element's setup in; columns, grid rows and
 * each cell's way to the write port out. No column is named here but the measures every takeoff
 * has: tabs, sets and inputs are the company's.
 *
 * - **Columns.** Source, the condition when the tab has several, status, the category sets, the
 *   inputs, sizes and measures; with a bid chosen its Role, Include, variables, the assembly's
 *   Formulas as calculator columns (WB48), and members. A condition's Formulas are measures.
 * - **Only what the job uses** (WB16: per tab, from what has values). A measure, size or member with
 *   no value on this tab goes to `extraColumns` (Show hidden columns), bar the condition kind's main
 *   measure, which a hand row is typed into.
 * - **Units.** A row's values are mm, mm², mm³ or counts; a cell shows the estimating unit of the
 *   quantity and `storedValue` turns a typed value back.
 * - **No Formulas with no bid**: the assembly's Formulas read through a throwaway estimate are
 *   gone; with no bid chosen a tab's calculated values are its work items.
 * - **Bands and groups.** Columns read under Takeoff, Calculated and the bid's name, with a row's $
 *   pinned last. Rows group by condition, or by family or a category set, as the tab's Group says.
 * - **Unsorted** (WB65, WB78). One line per condition: its name, the Family dropdown, its status and
 *   its quantities. Its rows sit behind the line's arrow, and the columns that say nothing of a
 *   condition (category sets, inputs, Role, Include) wait under Show hidden columns. A condition with
 *   no rows has a line too, so each one can be moved (`familyCellTarget`).
 * - **Totals.** A category's property is a place's value: Floor height adds up to nothing.
 * - **Origins.** `cellOrigin` is what the formula bar shows of a cell; a corrected value, an input
 *   set on the row and a condition's value over its family's wear the override dot (WB69).
 * - **Fields** (`field-columns.ts`). With a field list the tab's field columns take the place of
 *   its sets and inputs: one per field its families use, in the list's order, less what the tab
 *   hides (Show hidden columns has them). A cell shows the row's value; a value by hand or on its
 *   items wears the override dot, and clearing the cell is Reset, one level down, with the origin
 *   and the value below it in the formula bar. A row whose parts differ reads Mixed. Repeat reads
 *   ×N and shows only where a row repeats.
 * - **Work items** (always since `WE-5d`). A field with a work item leaves the field columns for a
 *   band of its own after every field and measure: its cells are the rows' quantities as
 *   `takeoffWorkItemRows` reads them (read-only), its Total their sum, so the grid and the Summary
 *   block cannot disagree. A column shows when the tab's default shows it or it has a quantity on
 *   this tab (`workItemColumnShown`); the rest wait in `extraColumns`, with `workItemsHidden` for
 *   "+N more" and `workItemMenu` for the Columns menu.
 * - **Status** (WB74, `row-status.ts`). It follows the chosen bid. A blank size reads Needs attention,
 *   the status key's word, and its blank input cells say so (WB77), with what the name reads when it
 *   reads a size (WB80). While the bid is on its way the cell stays blank, not a word it may take back.
 */
import type { ReactNode } from 'react'
import { assemblyColumnName, takeoffListText } from './contract/fields'
import { LEVELS_FIELD_ID, thicknessAlias } from '../project-records/fixed-fields'
import { AGENT_TAKEOFF_MEASURES } from '../agent/core/quantities'
import { unitFormulaSyntax } from '../formula/formula'
import { formulaListKey, formulaWithValues } from '../formula/formula-list'
import { measureQuantity, type TakeoffRowQuantity } from '../project-records/takeoff-rows'
import { takeoffSheetGridColumn, type TakeoffSheetColumnKind } from '../shell/takeoff-sheet-columns'
import {
  booleanField,
  choiceField,
  DEFAULT_FORMAT,
  type GridColumn,
  type GridColumnBand,
  type GridField,
  type GridFormatContext,
  type GridPickerEditor,
  moneyField,
  numberField,
  textField,
} from '../ui/grid/fields'
import { familyPickerRecord, familyPinned } from '../ui/family-picker'
import { type FilterPickerRecord, filterGridPicker } from '../ui/filter-picker'
import { buildRowModel } from '../ui/grid/row-model'
import type { GridCellMark, GridRow } from '../ui/grid/types'
import { findEstimatingUnit, TAKEOFF_QUANTITY_UNITS, takeoffValueInUnit } from '../units/estimating'
import type {
  TakeoffInputValue,
  TakeoffRow,
  TakeoffRowBid,
  TakeoffValue,
  TakeoffValueOrigin,
} from './contract/row'
import type { TakeoffField, TakeoffWriteScope, TakeoffWriteValue } from './contract/write-port'
import { familyPickerFamilies } from './family-label'
import { takeoffWorkItemRows, type TakeoffWorkItemField } from './contract/work-items'
import {
  workItemColumnShown,
  workItemColumnWidth,
  workItemMenuOrder,
  workItemPricedBy,
} from './work-item-columns'
import type { TakeoffElementSetup, TakeoffSetupInput, TakeoffSetupSet } from './row-model'
import {
  FIELD_MIXED,
  fieldCellSource,
  fieldChainView,
  fieldOriginWords,
  fieldReadOnlyReason,
  fieldValueWords,
  isOwnFieldValue,
  isTakeoffMeasureFieldId,
  MIXED_TEXT,
  mixedWords,
  repeatText,
  rowFieldCell,
  rowFieldId,
  rowHoldsOwnFieldValue,
  type TakeoffFieldCellSource,
  type TakeoffFieldChain,
  type TakeoffFieldChainLinks,
  type TakeoffSetupField,
  workItemFieldsOf,
} from './field-columns'
import {
  conditionStatusWord,
  rowStatusWord,
  type TakeoffBidStanding,
  type TakeoffStatusWord,
} from './contract/row-status'
import {
  sameName,
  type TakeoffElementLayout,
  type TakeoffInputUnit,
  type TakeoffInputUnits,
} from './workbook-setup'

/** The names of one bid's columns (`EstimateLinkSource.takeoffBidColumns`). */
export interface TakeoffBidColumns {
  variables: readonly { id: string; name: string; unit?: string }[]
  /** The assemblies' Formulas, one column by name; `text` by line id. */
  formulas?: readonly {
    id: string
    name: string
    unit?: string
    text: Readonly<Record<string, string>>
  }[]
  members: readonly { id: string; name: string; unit?: string }[]
}

export type UnitSystem = 'imperial' | 'metric'

const M_PER_MM = 1 / 1000
const SIZES = { Thickness: 'depth', Height: 'height', Width: 'width' } as const
type SizeName = keyof typeof SIZES

/** One column of a tab, with what its cells read and write. */
export type WorkbookColumn = {
  id: string
  kind: TakeoffSheetColumnKind
  header: string
  unit?: string
} & (
  | { of: 'text' }
  | { of: 'set'; set: TakeoffSetupSet }
  | {
      of: 'input'
      input: TakeoffSetupInput
      /** A length's own unit, which its cells read and take; absent: the system's. */
      length?: TakeoffInputUnit
    }
  | {
      of: 'measure'
      measure: string
      quantity: TakeoffRowQuantity
      size?: SizeName
      /** A condition's Formula (WB48): worked out, so no cell of it takes a value. */
      formula?: string
      /** A category's property (WB59): a place's value, so a tab's Total adds nothing up. */
      place?: true
      /** A Rows field's total (OP12): its rows', so no cell of it takes a value. */
      rowsTotal?: true
    }
  | { of: 'include' }
  | { of: 'variable'; variableId: string }
  | { of: 'formula'; key: string; text: Readonly<Record<string, string>> }
  | { of: 'member'; memberId: string }
  | { of: 'amount' }
  | { of: 'family'; choices: readonly TakeoffFamilyColumnChoice[] }
  | {
      /** takeoff-fields.md F20: a project field. */
      of: 'field'
      field: TakeoffSetupField
      /** What its numbers measure, so they read in the system's unit; `number`: as they are. */
      quantity: TakeoffRowQuantity
    }
  | {
      /** workbook-to-estimate.md WE7: a work item, worked out per row by the workbook, with no bid. */
      of: 'workItem'
      field: TakeoffSetupField
      item: TakeoffWorkItemField
      /** What its numbers measure, so they read in the system's unit; `number`: in `unit`. */
      quantity: TakeoffRowQuantity
      /** The header's second line (mockup screen 1): the item's code, "▦ by Mix", "No item". */
      pricedBy: string
      /** The same for the Summary block and the export: the code, "Table by Mix", "No item". */
      pricedByWords: string
      /** Each row's quantity in the stored number by row id (`takeoffWorkItemRows`); null: blank. */
      quantities: ReadonlyMap<string, number | null>
      /** Its total on this tab, in the stored number: `takeoffWorkItemRows`' `total`. */
      total: number
    }
)

/** A family the Family column offers (`id: 'new'`: the host's New family…). */
export interface TakeoffFamilyColumnChoice {
  id: string
  /** As the list reads (WB75). */
  name: string
  /** The family it is, for the picker's headings; absent: an action (New family…). */
  family?: { id: string; name: string }
}

/** How a tab's rows group (`groupChoices` lists what it offers). */
export type TakeoffRowGroup =
  | 'condition'
  | 'family'
  | { set: string }
  /** takeoff-fields.md F20: a choice field, by its setup key. */
  | { field: string }
  | 'level'
export type WorkbookGroupBy = TakeoffRowGroup

export const SOURCE_COLUMN = 'source'
const CONDITION_COLUMN = 'condition'
const STATUS_COLUMN = 'status'
const ROLE_COLUMN = 'bid:role'
const INCLUDE_COLUMN = 'bid:include'
const AMOUNT_COLUMN = 'bid:amount'
export const FAMILY_COLUMN = 'family'
const GROUP_KEY = '__condition'
/** Fits Needs attention. */
const STATUS_WIDTH = 112
/** A condition's name, where Unsorted's first column holds it. */
const NAME_WIDTH = 240

/** The tooltip of a row with blank sizes. */
export function blankSizesText(row: Pick<TakeoffRow, 'blankSizes' | 'nameSizes'>): string {
  const names = (row.blankSizes ?? []).map(({ name }) => name).join(', ')
  const read = row.nameSizes
    ? ` The name reads ${row.nameSizes.text}: confirm it in the Inspector.`
    : ''
  return `No ${names}, so no volume.${read}`
}

const ORIGIN_LABELS: Record<TakeoffValueOrigin, string> = {
  corrected: 'Corrected on the takeoff',
  row: 'Set on this row',
  zone: 'From its zone',
  category: 'From its category value',
  condition: 'From the condition',
  family: 'From the family',
  measured: 'Measured on the drawing',
  none: 'No value',
}

/** A measure's quantity: its name's, but for the one name that does not say. */
const quantityOf = (name: string): TakeoffRowQuantity =>
  name.trim().toLowerCase() === 'wall deduction' ? 'area' : measureQuantity(name)

/** A condition's Formula's quantity as it says; with none, by its name as a measure's. */
const formulaQuantity = (saved: string | undefined, name: string): TakeoffRowQuantity =>
  saved === 'length' || saved === 'area' || saved === 'volume' || saved === 'count'
    ? saved
    : saved === 'number'
      ? 'number'
      : quantityOf(name)

const unitCode = (quantity: TakeoffRowQuantity, system: UnitSystem): string | undefined =>
  quantity === 'number' ? undefined : TAKEOFF_QUANTITY_UNITS[quantity][system]

/** `value` (mm, mm², mm³, a count) as it reads in `system`. */
export function shownValue(
  value: number,
  quantity: TakeoffRowQuantity,
  system: UnitSystem,
): number {
  if (quantity === 'number') return value
  const unit = findEstimatingUnit(unitCode(quantity, system)!)
  return unit ? (takeoffValueInUnit(value, quantity, unit) ?? value) : value
}

/** What `shownValue` shows back as stored. */
export function storedValue(
  value: number,
  quantity: TakeoffRowQuantity,
  system: UnitSystem,
): number {
  if (quantity === 'number') return value
  const unit = findEstimatingUnit(unitCode(quantity, system)!)
  const { mmPower } = TAKEOFF_QUANTITY_UNITS[quantity]
  if (!unit || mmPower === 0) return value
  return (value * (unit.toBase ?? 1)) / M_PER_MM ** mmPower
}

/**
 * The Family column's value on `row` (WB75): its family while the list offers it, so a cell never
 * reads an id; null reads No family.
 */
const familyCellValue = (
  { family }: Pick<TakeoffRow, 'family'>,
  choices: readonly TakeoffFamilyColumnChoice[],
) => (family && choices.some(({ id }) => id === family.id) ? family.id : null)

/** The condition kind's main measure: always shown, a hand row's cell. */
const MAIN_MEASURE: Readonly<Record<string, string>> = {
  area: 'Area',
  linear: 'Length',
  perimeter: 'Length',
  count: 'Count',
}

const header = (name: string, unit: string | undefined) => (unit ? `${name} (${unit})` : name)

const isUsed = (value: unknown) => value !== null && value !== undefined && value !== 0

const knownOrder = (name: string) => {
  const at = (AGENT_TAKEOFF_MEASURES as readonly string[]).indexOf(name)
  return at < 0 ? AGENT_TAKEOFF_MEASURES.length : at
}

/** A set's or input's value on `row`: the entry of the id the row carries. */
const entryOf = <T>(map: Readonly<Record<string, T>>, ids: readonly string[]): T | undefined => {
  for (const id of ids) if (map[id] !== undefined) return map[id]
  return undefined
}

const idOn = (map: Readonly<Record<string, unknown>>, ids: readonly string[]) =>
  ids.find((id) => map[id] !== undefined)

/** The value of `column` on `row`, as the grid shows it. */
function cellValue(
  row: TakeoffRow,
  column: WorkbookColumn,
  bid: TakeoffRowBid | undefined,
  system: UnitSystem,
): unknown {
  switch (column.of) {
    case 'set':
      // Undefined reads as nothing, where a null reads "(No value)".
      if (setNotUsed(row, column)) return undefined
      return entryOf(row.categories, column.set.ids)?.value ?? null
    case 'input': {
      const value = entryOf(row.inputs, column.input.ids)?.value ?? null
      if (column.input.kind !== 'length' || typeof value !== 'number') return value
      return column.length
        ? (value * M_PER_MM) / column.length.metres
        : shownValue(value, 'length', system)
    }
    case 'measure': {
      const value = row.measures[column.measure]?.value ?? null
      return value === null ? null : shownValue(value, column.quantity, system)
    }
    case 'include':
      return bid ? bid.included : null
    case 'variable':
      return bid?.values[column.variableId] ?? null
    case 'formula':
      return bid?.formulas?.[column.key] ?? null
    case 'member':
      return bid?.memberQuantities[column.memberId] ?? null
    case 'amount':
      return bid?.amount ?? null
    case 'family':
      return familyCellValue(row, column.choices)
    case 'field':
      return fieldCellValue(row, column, system)
    case 'workItem':
      return workItemCellValue(row, column, system)
    default:
      if (column.id === SOURCE_COLUMN) return row.label
      if (column.id === CONDITION_COLUMN) return row.condition.name
      if (column.id === ROLE_COLUMN) return bid?.role ?? null
      return null
  }
}

/** A field's quantity, so a length reads in feet or metres and a volume in its unit (F20). */
const fieldQuantity = (field: TakeoffSetupField): TakeoffRowQuantity =>
  field.kind === 'length'
    ? 'length'
    : field.kind === 'number' && field.quantity && field.quantity !== 'number'
      ? field.quantity
      : 'number'

/** A field's number as stored (mm, mm³…) read in `system`'s unit. */
const fieldShown = (value: number, quantity: TakeoffRowQuantity, system: UnitSystem) =>
  quantity === 'number' ? value : shownValue(value, quantity, system)

type FieldColumn = Extract<WorkbookColumn, { of: 'field' }>
type WorkItemColumn = Extract<WorkbookColumn, { of: 'workItem' }>

/** The row's measure named `name`, exactly or case-insensitively, as `takeoffWorkItemRows` reads it. */
const hasMeasureNamed = (row: TakeoffRow, name: string) =>
  row.measures[name] !== undefined || Object.keys(row.measures).some((held) => sameName(held, name))

/**
 * A work item's cell (WE7): the row's quantity in the column's unit; null where its formula gives
 * nothing (a blank size, WB77); 0 where it reaches the row and gives 0 (WE27: no line); undefined
 * where its field does not reach the row.
 */
function workItemCellValue(row: TakeoffRow, column: WorkItemColumn, system: UnitSystem): unknown {
  const held = column.quantities.get(row.id)
  if (held === null) return null
  if (held !== undefined) return fieldShown(held, column.quantity, system)
  const cell = rowFieldCell(row.fields, column.field)
  if (cell?.notUsed) return undefined
  return cell || hasMeasureNamed(row, column.item.name) ? 0 : undefined
}

/** A work item's column as a field's, for what reads a field cell (its mark, its chain). */
const asFieldColumn = (column: WorkItemColumn): FieldColumn => ({
  id: column.id,
  kind: column.kind,
  header: column.header,
  ...(column.unit ? { unit: column.unit } : {}),
  of: 'field',
  field: column.field,
  quantity: column.quantity,
})

/**
 * The value of a field column on `row`: undefined where the row has none or its family does not
 * use the field (it reads nothing), `FIELD_MIXED` where its parts differ (F6), Repeat as a number.
 */
function fieldCellValue(row: TakeoffRow, column: FieldColumn, system: UnitSystem): unknown {
  const cell = rowFieldCell(row.fields, column.field)
  if (column.field.repeat)
    return row.repeat ?? (typeof cell?.value === 'number' ? cell.value : row.fields ? 1 : undefined)
  if (!cell || cell.notUsed) return undefined
  if (column.field.kind === 'rows') return rowsCellText(row, column.field, system)
  if (cell.parts?.length) return FIELD_MIXED
  const { value } = cell
  if (Array.isArray(value)) return value.length ? takeoffListText(value) : null
  return typeof value === 'number' ? fieldShown(value, column.quantity, system) : value
}

/** What a Rows cell reads with none (OP33). */
const ROWS_NONE = 'No rows'

const ROWS_NUMBER = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 })

/**
 * A Rows field's one cell (the plan's "Workbook"): `6 · 98.14 SF`, the row's Qty, then its first total,
 * both as the row's own measures read them. A field of no rows on this row: `No rows`.
 */
export function rowsCellText(
  row: Pick<TakeoffRow, 'measures'>,
  field: Pick<TakeoffSetupField, 'totals'>,
  system: UnitSystem,
): string {
  const [qty, ...totals] = field.totals ?? []
  const count = qty && row.measures[qty.name]?.value
  if (typeof count !== 'number') return ROWS_NONE
  const first = totals[0]
  const value = first && row.measures[first.name]?.value
  if (typeof value !== 'number') return ROWS_NUMBER.format(count)
  const unit = unitCode(first.quantity, system)
  const shown = ROWS_NUMBER.format(shownValue(value, first.quantity, system))
  return `${ROWS_NUMBER.format(count)} · ${shown}${unit ? ` ${unit}` : ''}`
}

/** A field's number as the tooltips name it, in the unit its column shows. */
const fieldNumberWords =
  (column: Pick<FieldColumn, 'field' | 'quantity' | 'unit'>, system: UnitSystem) =>
  (value: number) => {
    if (column.field.repeat) return repeatText(value)
    const shown = Number(fieldShown(value, column.quantity, system).toFixed(3))
    return column.unit ? `${shown} ${column.unit}` : String(shown)
  }

/** The list of columns of a tab; `used` says which have a value on it. */
function columnsOf(
  rows: readonly TakeoffRow[],
  setup: TakeoffElementSetup,
  bidColumns: TakeoffBidColumns | null,
  system: UnitSystem,
  inputUnits: TakeoffInputUnits,
  familyChoices: readonly TakeoffFamilyColumnChoice[] | null,
  workItems: { tables?: ReadonlyMap<string, string> } = {},
  sourceHeader?: string,
): WorkbookColumn[] {
  const out: WorkbookColumn[] = [
    {
      id: SOURCE_COLUMN,
      kind: 'source',
      header: sourceHeader ?? (familyChoices ? 'Condition' : 'Source'),
      of: 'text',
    },
  ]
  if (setup.conditions.length > 1 && !familyChoices && !sourceHeader)
    out.push({ id: CONDITION_COLUMN, kind: 'condition', header: 'Condition', of: 'text' })
  if (familyChoices)
    out.push({
      id: FAMILY_COLUMN,
      kind: 'status',
      header: 'Family',
      of: 'family',
      choices: familyChoices,
    })
  out.push({ id: STATUS_COLUMN, kind: 'status', header: 'Status', of: 'text' })
  // F20: with a field list, its fields are the tab's columns in place of its sets and inputs.
  const fields = setup.fields
  // WE7: a work item is a column of its own band, after the measures.
  const isWorkItem = (field: TakeoffSetupField) => field.kind === 'number' && !!field.workItem
  for (const field of fields ?? []) {
    if (isWorkItem(field)) continue
    const quantity = fieldQuantity(field)
    const unit = field.repeat
      ? undefined
      : quantity !== 'number'
        ? unitCode(quantity, system)
        : field.unit
    out.push({
      id: `fld:${field.key}`,
      kind: field.kind === 'choice' && !field.several ? 'category' : 'input',
      header: header(field.name, unit),
      ...(unit ? { unit } : {}),
      of: 'field',
      field,
      quantity,
    })
  }
  for (const set of fields ? [] : setup.sets)
    out.push({ id: `cat:${set.key}`, kind: 'category', header: set.name, of: 'set', set })
  for (const input of fields ? [] : setup.inputs) {
    const own = input.kind === 'length' ? inputUnits[input.key] : undefined
    const length = own && (own.system ?? system) === system ? own : undefined
    const unit = input.kind === 'length' ? (length?.code ?? unitCode('length', system)) : undefined
    out.push({
      id: `in:${input.key}`,
      kind: 'input',
      header: header(input.name, unit),
      ...(unit ? { unit } : {}),
      of: 'input',
      input,
      ...(length ? { length } : {}),
    })
  }
  // A measure of a field's or an input's name shows once, as the field or the input (F20): a
  // formula field such as Volume is a measure of the row too, which its column already shows.
  const inputNames = new Set(
    [...setup.inputs, ...(fields ?? [])].flatMap((input) => {
      // A saved list's field still called Depth is the Thickness size's column too.
      const other = thicknessAlias(input.name)
      return [input.name, ...(other ? [other] : [])].map((name) => name.trim().toLowerCase())
    }),
  )
  const names = new Set<string>(Object.keys(SIZES))
  for (const { kind } of setup.conditions) {
    const main = MAIN_MEASURE[kind]
    if (main) names.add(main)
  }
  for (const row of rows) for (const name of Object.keys(row.measures)) names.add(name)
  const measures = [...names]
    .filter((name) => !inputNames.has(name.trim().toLowerCase()))
    .sort((a, b) => knownOrder(a) - knownOrder(b))
  for (const measure of measures) {
    const size = (measure in SIZES ? measure : undefined) as SizeName | undefined
    // A preset such as Volume is a measure of the row too, which a correction reads.
    const formula = setup.formulas?.find(
      ({ name }) => sameName(name, measure) && knownOrder(name) === AGENT_TAKEOFF_MEASURES.length,
    )
    const place = setup.placeProperties?.some((name) => sameName(name, measure))
    // OP12: a Rows field's total is a measure, in what its variable measures.
    const rowsTotal = (fields ?? [])
      .flatMap((field) => field.totals ?? [])
      .find(({ name }) => sameName(name, measure))
    const quantity = rowsTotal
      ? rowsTotal.quantity
      : formula
        ? formulaQuantity(formula.quantity, measure)
        : setup.lengthProperties?.some((name) => sameName(name, measure))
          ? 'length'
          : quantityOf(measure)
    const unit = unitCode(quantity, system)
    out.push({
      id: `m:${measure}`,
      kind: size ? 'size' : 'measure',
      header: header(measure, unit),
      ...(unit ? { unit } : {}),
      of: 'measure',
      measure,
      quantity,
      ...(size ? { size } : {}),
      ...(formula ? { formula: formula.formula } : {}),
      ...(place ? { place: true as const } : {}),
      ...(rowsTotal ? { rowsTotal: true as const } : {}),
    })
  }
  // WE7, WE20: each work item's rows and total, read once by the contract's one reading.
  for (const field of (fields ?? []).filter(isWorkItem)) {
    const [item] = workItemFieldsOf({ fields: [field] })
    if (!item) continue
    const [read] = takeoffWorkItemRows([item], rows, { elementId: '' })
    const quantities = new Map<string, number | null>()
    for (const entry of read?.rows ?? []) quantities.set(entry.rowId, entry.quantity)
    for (const rowId of read?.blank ?? []) quantities.set(rowId, null)
    const quantity = fieldQuantity(field)
    const unit = quantity !== 'number' ? unitCode(quantity, system) : field.unit
    const priced = item.workItem.pricedBy
    const words = workItemPricedBy(
      priced,
      priced?.kind === 'table' ? workItems.tables?.get(priced.recordId) : undefined,
    )
    out.push({
      id: workItemColumnId(field.key),
      kind: 'workItem',
      header: header(field.name, unit),
      ...(unit ? { unit } : {}),
      of: 'workItem',
      field,
      item,
      quantity,
      pricedBy: words.short,
      pricedByWords: words.long,
      quantities,
      total: read?.total ?? 0,
    })
  }
  // WB48: the assembly's Formulas beside the condition's, which are measures of the row. One name
  // on both says which it is: the two can differ, and only the assembly's prices.
  const formulaColumn = (
    formula: { id: string; name: string; unit?: string },
    text: Readonly<Record<string, string>>,
  ): WorkbookColumn => {
    const twice =
      measures.some((name) => sameName(name, formula.name)) ||
      (fields ?? []).some(
        (field) =>
          sameName(field.name, formula.name) &&
          rows.some((row) => rowFieldCell(row.fields, field)?.formula !== undefined),
      )
    return {
      id: `fml:${formula.id}`,
      kind: 'formula',
      header: header(twice ? assemblyColumnName(formula.name) : formula.name, formula.unit),
      ...(formula.unit ? { unit: formula.unit } : {}),
      of: 'formula',
      key: formula.id,
      text,
    }
  }
  if (bidColumns) {
    for (const formula of bidColumns.formulas ?? []) out.push(formulaColumn(formula, formula.text))
    for (const member of bidColumns.members)
      out.push({
        id: `mem:${member.id}`,
        kind: 'member',
        header: header(member.name, member.unit),
        ...(member.unit ? { unit: member.unit } : {}),
        of: 'member',
        memberId: member.id,
      })
    out.push({ id: ROLE_COLUMN, kind: 'role', header: 'Role', of: 'text' })
    out.push({ id: INCLUDE_COLUMN, kind: 'include', header: 'Include', of: 'include' })
    for (const variable of bidColumns.variables)
      out.push({
        id: `var:${variable.id}`,
        kind: 'input',
        header: `${header(variable.name, variable.unit)} (bid)`,
        ...(variable.unit ? { unit: variable.unit } : {}),
        of: 'variable',
        variableId: variable.id,
      })
    out.push({ id: AMOUNT_COLUMN, kind: 'member', header: '$', of: 'amount' })
  }
  return out
}

/** Whether `column` is a set limited to other families than `row`'s (TK28): its cell is shut. */
const setNotUsed = (row: TakeoffRow, column: WorkbookColumn) =>
  (column.of === 'set' && column.set.ids.some((id) => row.setsNotUsed?.includes(id))) ||
  (column.of === 'field' && !!rowFieldCell(row.fields, column.field)?.notUsed)

/** Why read-only field `column` takes no edit on `row` (F23), or undefined. */
const fieldLocked = (row: TakeoffRow, column: WorkbookColumn) =>
  column.of === 'field' ? fieldReadOnlyReason(row.fields, column.field) : undefined

/** Whether a read-only row or a calculated column shuts `column`. */
function takesWrite(row: TakeoffRow, column: WorkbookColumn, bid: TakeoffRowBid | undefined) {
  if (row.readOnly) return false
  switch (column.of) {
    case 'set':
      return !setNotUsed(row, column)
    case 'input':
      return true
    case 'field':
      // OP14: rows are an object's, and a hand row has none.
      if (column.field.kind === 'rows' && row.source.kind !== 'measured') return false
      // F3: a measure is the drawing's; a Mixed cell is typed over as a whole (F6).
      return (
        !setNotUsed(row, column) &&
        !fieldLocked(row, column) &&
        !column.field.ids.some(isTakeoffMeasureFieldId)
      )
    case 'measure':
      // Width is the condition's; a hand row's is its own. A Rows field's total is its rows'.
      return (
        !column.formula &&
        !column.rowsTotal &&
        !(column.size === 'Width' && row.source.kind === 'measured')
      )
    case 'include':
      // WB70: with no line the tick binds the condition or says why not: a click is never lost.
      return true
    case 'variable':
      return !!bid
    default:
      return false
  }
}

const gridColumnOf = (
  column: WorkbookColumn,
  format: GridFormatContext,
  noValue: string,
  rowsEditor?: WorkbookRowsEditor,
): GridColumn => {
  const spec = { id: column.id, kind: column.kind, header: column.header }
  if (column.of === 'amount')
    return {
      id: column.id,
      header: column.header,
      width: 110,
      field: moneyField(format),
      editable: false,
      pinEnd: true,
    }
  if (column.of === 'family')
    return {
      id: column.id,
      header: column.header,
      width: 200,
      field: familyField(column.choices),
      editable: true,
      editOnClick: true,
      // A pick moves the whole condition: the selection has no business on the row below.
      stayOnChoice: true,
    }
  if (column.of === 'field') return fieldGridColumn(column, format, noValue, rowsEditor)
  if (column.of === 'set')
    return takeoffSheetGridColumn(spec, {
      format,
      choices: column.set.values.map((value) => ({ value, label: value })),
      noValue,
    })
  if (column.of === 'input' && column.input.kind === 'choice')
    return {
      id: column.id,
      header: column.header,
      width: 110,
      field: choiceField(
        (column.input.choices ?? []).map((value) => ({ value, label: value })),
        { blank: noValue },
      ),
      editable: true,
    }
  if (column.of === 'input' && column.input.kind === 'boolean')
    return {
      id: column.id,
      header: column.header,
      width: 72,
      field: booleanField(),
      editable: true,
    }
  if (column.of === 'text' && column.kind === 'role')
    return { ...takeoffSheetGridColumn({ ...spec, kind: 'status' }, { format }) }
  const shown = takeoffSheetGridColumn(spec, { format })
  if (column.id === STATUS_COLUMN) return { ...shown, width: STATUS_WIDTH }
  // WE7: the name on the header's first line, what prices it beneath (the item's code or "▦ by
  // Mix"), in a width that fits a typical name.
  if (column.of === 'workItem')
    return {
      ...shown,
      width: workItemColumnWidth(column.header, column.pricedBy),
      subHeader: column.pricedBy,
    }
  return column.of === 'measure' && column.place
    ? { ...shown, field: { ...shown.field, aggregate: 'none' } }
    : shown
}

/** `field` reading Mixed where a row's parts differ (F6). */
const withMixed = (field: GridField): GridField => ({
  ...field,
  format: (value) => (value === FIELD_MIXED ? MIXED_TEXT : field.format(value)),
  seed: (value) => (value === FIELD_MIXED ? '' : field.seed(value)),
})

/** The grid column of a field (F20): a choice as a dropdown, several as names, Repeat as ×N. */
function fieldGridColumn(
  column: FieldColumn,
  format: GridFormatContext,
  noValue: string,
  rowsEditor?: WorkbookRowsEditor,
): GridColumn {
  const { field } = column
  const base = { id: column.id, header: column.header, editable: true }
  // The plan's "Workbook": one cell, opening the same table; a clear is Reset, as any field's (F5).
  if (field.kind === 'rows')
    return {
      ...base,
      width: 150,
      editOnClick: true,
      stayOnChoice: true,
      field: {
        ...textField(),
        parse: (text) =>
          text.trim() ? { ok: false, reason: 'read-only' } : { ok: true, value: null },
        ...(rowsEditor
          ? {
              picker: {
                wide: true,
                render: (editor: GridPickerEditor) => rowsEditor(editor.rowId, field),
              },
            }
          : {}),
      },
    }
  if (field.repeat) {
    const number = numberField(3, format, 'none')
    return { ...base, width: 72, field: { ...number, format: (value) => repeatText(value) } }
  }
  if (field.kind === 'choice' && !field.several)
    return {
      ...base,
      width: 130,
      field: withMixed(
        choiceField(
          (field.choices ?? []).map((value) => ({ value, label: value })),
          { blank: noValue },
        ),
      ),
    }
  if (field.kind === 'choice') return { ...base, width: 150, field: withMixed(textField()) }
  if (field.kind === 'boolean') return { ...base, width: 72, field: withMixed(booleanField()) }
  const summed =
    column.quantity === 'area' || column.quantity === 'volume' || column.quantity === 'count'
  return { ...base, width: 100, field: withMixed(numberField(3, format, summed ? 'sum' : 'none')) }
}

/** A tab as the grid shows it. */
export interface WorkbookGrid {
  columns: GridColumn[]
  /** Columns with no value on this tab (WB16). */
  extraColumns: GridColumn[]
  /** Columns frozen by default: none. A person's layout freezes its own. */
  frozen: number
  rows: GridRow[]
  specs: ReadonlyMap<string, WorkbookColumn>
  byRow: ReadonlyMap<string, TakeoffRow>
  /** The units its cells show, and so the units a typed cell is in. */
  system: UnitSystem
  /** How many calculated columns show, of how many the tab has. */
  calculatedCounts: { shown: number; total: number }
  /** What the tab's rows can group by, with their labels. */
  groupChoices: readonly { id: string; group: TakeoffRowGroup; label: string }[]
  /** The condition each row stands for on Unsorted, by grid row id: a pick moves it. */
  familyCells: ReadonlyMap<string, TakeoffFamilyCell>
  /** Unsorted's lines (WB78), by grid row id: what each shows of its rows. */
  conditionLines: ReadonlyMap<string, GridRow['values']>
  /** A row's word (WB74); null while the chosen bid is on its way. */
  status(row: TakeoffRow): TakeoffStatusWord | null
  /** WE34: work item columns waiting in Columns ("+N more"). */
  workItemsHidden: number
  /** WE34: the Columns menu's work items: those with a quantity on this tab, then those with none. */
  workItemMenu: {
    withQuantity: readonly WorkbookWorkItemEntry[]
    none: readonly WorkbookWorkItemEntry[]
  }
}

/** A work item as the Columns menu lists it (mockup "Work items, the harder cases", screen C). */
export interface WorkbookWorkItemEntry {
  /** Its grid column (`wi:` and the field's key). */
  columnId: string
  /** The field's setup key (`TakeoffSetupField.key`): what a header click opens the panel by. */
  key: string
  name: string
  unit?: string
  /** Its total on this tab in the stored number (`takeoffWorkItemRows`); 0: no quantity. */
  total: number
  /** The same in the unit its column shows. */
  shownTotal: number
  /** Whether its column shows (WE34). */
  shown: boolean
  /** The header's second line. */
  pricedBy: string
}

/** The condition a Family cell moves. */
export interface TakeoffFamilyCell {
  scopeId: string
  conditionId: string
  /** A Default, which stays out of families. */
  seeded: boolean
}

/** What a Rows cell opens (the plan's "Workbook"): the host's table for row `rowId`. */
export type WorkbookRowsEditor = (rowId: string, field: TakeoffSetupField) => ReactNode

export interface WorkbookGridInput {
  /** Draws what a Rows cell opens; absent: the cell only reads. */
  rowsEditor?: WorkbookRowsEditor
  rows: readonly TakeoffRow[]
  setup: TakeoffElementSetup
  bid?: (TakeoffBidStanding & { columns: TakeoffBidColumns }) | null
  /** A bid is chosen and its side not read yet: the status waits for it. */
  bidReading?: boolean
  /** Cell values on their way to the port, by `cellKey`. */
  pending?: ReadonlyMap<string, unknown>
  /** Refused cells, by `cellKey`: the sentence. */
  refused?: ReadonlyMap<string, string>
  collapsed?: ReadonlySet<string>
  format?: GridFormatContext
  system?: UnitSystem
  /** Whether a line adds a hand row. */
  placeholder?: boolean
  /** The company's layout of this element, under a person's own (WB16). */
  savedLayout?: Pick<TakeoffElementLayout, 'order' | 'hidden'> | null
  /** The tab's length inputs' own units, by input key (`inputUnitsOf`). */
  inputUnits?: TakeoffInputUnits
  /** The chosen bid's name, over its columns. */
  bidName?: string
  /** Calculated columns with no value on this tab show too. */
  showAllCalculated?: boolean
  /** How rows group; absent: by condition. */
  groupBy?: TakeoffRowGroup
  /** Unsorted's Family column (WB65), which makes its rows one line per condition (WB78). */
  familyColumn?: { choices: readonly TakeoffFamilyColumnChoice[] } | null
  /** Unsorted's lines showing their rows, by `conditionLineId`. */
  openLines?: ReadonlySet<string>
  /** F29: only the rows holding a value by hand or on their items. */
  overridesOnly?: boolean
  /** A lookup table's axes by name ("Mix"), by its record id, for "▦ by Mix"; absent: its name. */
  workItemTables?: ReadonlyMap<string, string>
  /**
   * WE41: the cost book template's example rows (`template-grid.tsx`): `band` labels the takeoff's
   * band, `source` heads the rows' names, and the rows are not grouped. Absent: a project's sheet.
   */
  examples?: { band: string; source: string }
}

export const cellKey = (rowId: string, columnId: string) => `${rowId}\u0000${columnId}`

const NO_VALUE = '(No value)'
/** A work item's grid column id, by its field's setup key (`TakeoffSetupField.key`). */
export const workItemColumnId = (key: string) => `wi:${key}`

/** The band over the work item columns (mockup screen 1, WE34). */
export const WORK_ITEMS_BAND = 'Work items'
/** Grouped by a set a row's family does not use (TK28): it has none, which is not (No value). */
const NOT_USED = 'Not used'
const NO_FAMILY = 'No family'

/**
 * The Family column's field: the families by their path in the family picker, No family and the
 * ways forward (New family…, Apply a template…) pinned above them, as the grid's picker has no
 * footer. Values are the choices' ids, the blank No family.
 */
function familyField(choices: readonly TakeoffFamilyColumnChoice[]): GridField {
  const families = familyPickerFamilies(choices.flatMap(({ family }) => (family ? [family] : [])))
  const ways: FilterPickerRecord[] = choices
    .filter(({ family }) => !family)
    .map(({ id, name }) => ({ value: id, title: name }))
  return {
    ...choiceField(
      choices.map(({ id, name }) => ({ value: id, label: name })),
      { blank: NO_FAMILY },
    ),
    picker: filterGridPicker({
      label: 'Families',
      searchPlaceholder: 'Family name',
      records: families.map(familyPickerRecord),
      pinned: (_rowId, value) =>
        familyPinned(families, value ?? '', { value: '', label: NO_FAMILY }, ways),
    }),
  }
}
const NO_ROWS = 'No rows yet'
const LINE_NOTE = 'It adds up its rows. Open the arrow to change one.'

const isCalculated = (column: WorkbookColumn) => column.of === 'formula' || column.of === 'member'

/** On Unsorted's lines: a category or input is a row's, and Role and Include a bid's. */
const saysNothingOfCondition = (column: WorkbookColumn) =>
  column.of === 'set' ||
  column.of === 'input' ||
  column.of === 'field' ||
  column.of === 'include' ||
  column.id === ROLE_COLUMN

const isBidColumn = (column: WorkbookColumn) =>
  column.id === ROLE_COLUMN ||
  column.of === 'include' ||
  column.of === 'variable' ||
  column.of === 'amount'

/** A set of a tab that `group` names; the Levels set for `level`. */
const groupSet = (setup: TakeoffElementSetup, group: TakeoffRowGroup | undefined) =>
  group === 'level'
    ? setup.sets.find((set) => set.severalValues)
    : typeof group === 'object' && 'set' in group
      ? setup.sets.find((set) => set.key === group.set)
      : undefined

/** A field of a tab that `group` names (F20); the Levels field, several in copies, for `level`. */
const groupField = (setup: TakeoffElementSetup, group: TakeoffRowGroup | undefined) =>
  group === 'level'
    ? setup.fields?.find((field) => field.ids.includes(LEVELS_FIELD_ID))
    : typeof group === 'object' && 'field' in group
      ? setup.fields?.find((field) => field.key === group.field)
      : undefined

/** What a row groups under by `field`: its value, Mixed, Not used or (No value). */
function fieldGroupKey(row: TakeoffRow, field: TakeoffSetupField): string {
  const cell = rowFieldCell(row.fields, field)
  if (cell?.notUsed) return NOT_USED
  if (cell?.parts?.length) return MIXED_TEXT
  const value = cell?.value ?? null
  return value === null || (Array.isArray(value) && !value.length)
    ? NO_VALUE
    : fieldValueWords(value)
}

/** The grid row id of the line of `conditionId` on Unsorted (WB78). */
export const conditionLineId = (scopeId: string, conditionId: string) =>
  `condition:${scopeId}:${conditionId}`

/** What a line of Unsorted takes from its condition. */
type LineHead = Pick<TakeoffRow, 'projectId' | 'condition' | 'priced' | 'family'> & {
  source: { scope: TakeoffRow['source']['scope'] }
}

/** Unsorted's line of a condition: a row to select, inspect and move, holding nothing of its own. */
const conditionLine = ({
  projectId,
  source: { scope },
  condition,
  priced,
  family,
}: LineHead): TakeoffRow => ({
  id: conditionLineId(scope.id, condition.id) as TakeoffRow['id'],
  projectId,
  source: { kind: 'hand', handRowId: '', scope },
  label: condition.name,
  condition,
  ...(family ? { family } : {}),
  status: priced ? 'priced' : 'unpriced',
  priced,
  categories: {},
  measures: {},
  inputs: {},
  readOnly: { code: 'condition-line', message: LINE_NOTE },
})

/** A Formula that reads a volume or an area, such as Net volume: a height's has no sum. */
const isQuantityFormula = (column: WorkbookColumn) => {
  if (column.of !== 'formula' || !column.unit) return false
  const dimension = findEstimatingUnit(column.unit)?.dimension
  return dimension === 'volume' || dimension === 'area'
}

/** A line's cell: a sum where the column adds up, else what every row of it says. */
function lineValue(
  cells: readonly unknown[],
  column: GridColumn | undefined,
  spec: WorkbookColumn,
): unknown {
  const held = cells.filter((cell) => cell !== null && cell !== undefined)
  if (!held.length) return null
  if (column?.field.aggregate === 'sum' || isQuantityFormula(spec))
    return held.reduce<number>((sum, cell) => sum + (typeof cell === 'number' ? cell : 0), 0)
  return held.length === cells.length && held.every((cell) => cell === held[0]) ? held[0] : null
}

/** F29: a row holding a value by hand or on its items, a correction of a measure among them. */
const holdsOverride = (row: TakeoffRow) =>
  rowHoldsOwnFieldValue(row.fields) ||
  Object.values(row.measures).some((measure) => measure.origin === 'corrected')

/** The grid of a tab. */
export function workbookGrid(input: WorkbookGridInput): WorkbookGrid {
  const { rows, setup, bid = null, pending, refused, bidReading = false } = input
  const format = input.format ?? DEFAULT_FORMAT
  const system = input.system ?? 'imperial'
  const familyChoices = input.familyColumn?.choices ?? null
  const sorting = !!familyChoices
  // F29: the columns stand as they are, so the filter moves no column; only the rows go.
  const listed = input.overridesOnly ? rows.filter(holdsOverride) : rows
  const specs = columnsOf(
    rows,
    setup,
    bid?.columns ?? null,
    system,
    input.inputUnits ?? {},
    familyChoices,
    input.workItemTables ? { tables: input.workItemTables } : {},
    input.examples?.source,
  )
  const status = (row: TakeoffRow) =>
    bidReading && !row.blankSizes?.length ? null : rowStatusWord(row, bid)
  const value = (row: TakeoffRow, column: WorkbookColumn) => {
    if (column.id === STATUS_COLUMN) return status(row)
    const key = cellKey(row.id, column.id)
    return pending?.has(key)
      ? pending.get(key)
      : cellValue(row, column, bid?.rows.get(row.id), system)
  }
  const always = new Set(
    setup.conditions.flatMap(({ kind }) => (MAIN_MEASURE[kind] ? [MAIN_MEASURE[kind]] : [])),
  )
  const { savedLayout } = input
  const named = (names: readonly string[] | undefined, column: WorkbookColumn) =>
    (names ?? []).findIndex((name) => sameName(name, column.header.replace(/ \([^)]*\)$/, '')))
  // F18: Repeat shows where a row repeats; F20: a field the tab hides waits under Show hidden.
  const repeats = (column: WorkbookColumn) =>
    rows.some((row) => {
      const held = value(row, column)
      return typeof held === 'number' && held !== 1
    })
  // WE34: a work item shows when the tab's default shows it (listed in the book group's order, as
  // `addWorkItem` puts a new one, and hidden by neither) or when it has a quantity on this tab.
  const defaultShows = (column: WorkItemColumn) =>
    !column.field.hidden &&
    named(savedLayout?.hidden, column) < 0 &&
    named(savedLayout?.order, column) >= 0
  const workItemShows = (column: WorkbookColumn) =>
    column.of !== 'workItem' || workItemColumnShown(defaultShows(column), column.total)
  const shown = specs
    .filter(
      (column) =>
        column.of !== 'field' ||
        (!column.field.hidden && (!column.field.repeat || repeats(column))),
    )
    .filter(workItemShows)
    .filter(
      (column) =>
        (column.of !== 'measure' &&
          column.of !== 'member' &&
          column.of !== 'variable' &&
          column.of !== 'amount' &&
          column.of !== 'formula') ||
        (column.of === 'measure' && always.has(column.measure)) ||
        (input.showAllCalculated && isCalculated(column)) ||
        rows.some((row) => isUsed(value(row, column))),
    )
    .filter((column) => column.of === 'workItem' || named(savedLayout?.hidden, column) < 0)
    // WB78: what says nothing of a condition waits under Show hidden columns.
    .filter((column) => !sorting || !saysNothingOfCondition(column))
  if (savedLayout?.order?.length) {
    // The company's order reorders within a band, never across one: the project's takeoff, then
    // what is calculated, then the bid's, each band once. The row's name leads its band.
    const count = savedLayout.order.length
    const band = (column: WorkbookColumn) =>
      isBidColumn(column) ? 3 : isCalculated(column) ? 2 : column.of === 'workItem' ? 1 : 0
    const rank = (column: WorkbookColumn) => {
      if (column.kind === 'source' || column.kind === 'condition') return -1
      const at = named(savedLayout.order, column)
      return at < 0 ? count : at
    }
    const places = new Map(shown.map((column, at) => [column.id, at]))
    shown.sort(
      (a, b) =>
        band(a) - band(b) || rank(a) - rank(b) || (places.get(a.id) ?? 0) - (places.get(b.id) ?? 0),
    )
  }
  const shownIds = new Set(shown.map((column) => column.id))
  // Bands say whose a column is, so they show only with something to tell apart.
  const banded = shown.some(
    (column) => isCalculated(column) || isBidColumn(column) || column.of === 'workItem',
  )
  const workItemSpecs = specs.filter((column): column is WorkItemColumn => column.of === 'workItem')
  const workItemsShown = workItemSpecs.filter((column) => shownIds.has(column.id)).length
  const workItemBand: GridColumnBand = {
    id: 'workItems',
    label:
      workItemsShown === workItemSpecs.length
        ? WORK_ITEMS_BAND
        : `${WORK_ITEMS_BAND} · ${workItemsShown} of ${workItemSpecs.length} shown`,
    tone: 'workItem',
  }
  const bandOf = (column: WorkbookColumn): GridColumnBand =>
    isBidColumn(column)
      ? { id: 'bid', label: input.bidName ?? 'Bid', tone: 'bid' }
      : column.of === 'workItem'
        ? workItemBand
        : isCalculated(column)
          ? { id: 'calculated', label: 'Calculated', tone: 'calculated' }
          : {
              id: 'takeoff',
              label: input.examples?.band ?? 'Takeoff · the project’s',
              tone: 'takeoff',
            }
  const gridColumn = (column: WorkbookColumn) => {
    const made = gridColumnOf(column, format, NO_VALUE, input.rowsEditor)
    const built = sorting && column.id === SOURCE_COLUMN ? { ...made, width: NAME_WIDTH } : made
    return banded ? { ...built, band: bandOf(column) } : built
  }
  const columns = shown.map(gridColumn)
  const extraColumns = specs.filter((column) => !shownIds.has(column.id)).map(gridColumn)
  // Nothing is frozen until someone freezes it (Freeze up to this column, saved in their layout):
  // frozen categories held the calculated columns off a screen of ordinary width.
  const frozen = 0
  const byRow = new Map(rows.map((row) => [row.id as string, row]))
  const familyCells = new Map<string, TakeoffFamilyCell>()
  const seeded = new Set(setup.conditions.flatMap((entry) => (entry.seeded ? [entry.id] : [])))
  const familyCell = (scopeId: string, conditionId: string): TakeoffFamilyCell => ({
    scopeId,
    conditionId,
    seeded: seeded.has(conditionId),
  })
  // Unsorted's lines, in the rows' order, then those with no rows: a project condition shows in each
  // PDF holding it, one line, moved once.
  const sheets = new Map<string, { head: LineHead; rows: TakeoffRow[] }>()
  if (sorting) {
    for (const row of listed) {
      const id = conditionLineId(row.source.scope.id, row.condition.id)
      const held = sheets.get(id)
      if (held) held.rows.push(row)
      else sheets.set(id, { head: row, rows: [row] })
      familyCells.set(row.id, familyCell(row.source.scope.id, row.condition.id))
    }
    const withRows = new Set(rows.map((row) => row.condition.id))
    for (const entry of new Map(setup.conditions.map((one) => [one.id, one])).values())
      if (!withRows.has(entry.id) && !input.overridesOnly)
        sheets.set(conditionLineId(entry.scope.id, entry.id), {
          head: {
            projectId: rows[0]?.projectId ?? '',
            source: { scope: entry.scope },
            condition: { id: entry.id, name: entry.name, kind: entry.kind },
            priced: entry.priced,
            ...(entry.family ? { family: entry.family } : {}),
          },
          rows: [],
        })
  }
  const lines: TakeoffRow[] = sorting ? [] : [...listed]
  const lineValues = new Map<string, GridRow['values']>()
  const shownColumns = new Map([...columns, ...extraColumns].map((column) => [column.id, column]))
  for (const [id, sheet] of sheets) {
    const line = conditionLine(sheet.head)
    byRow.set(id, line)
    familyCells.set(id, familyCell(line.source.scope.id, line.condition.id))
    lines.push(line, ...(input.openLines?.has(id) ? sheet.rows : []))
    const values: Record<string, unknown> = {}
    for (const column of specs)
      values[column.id] = lineValue(
        sheet.rows.map((row) => value(row, column)),
        shownColumns.get(column.id),
        column,
      )
    values[SOURCE_COLUMN] = line.label
    values[STATUS_COLUMN] = sheet.rows.length
      ? conditionStatusWord(sheet.rows.map(status))
      : NO_ROWS
    if (familyChoices) values[FAMILY_COLUMN] = familyCellValue(line, familyChoices)
    lineValues.set(id, values)
  }
  const several = setup.conditions.length > 1
  const groupingField = groupField(setup, input.groupBy)
  const set = groupingField ? undefined : groupSet(setup, input.groupBy)
  const byFamily = input.groupBy === 'family'
  const grouped = byFamily || !!set || !!groupingField
  const groupKeyOf = (row: TakeoffRow) =>
    byFamily
      ? (row.family?.name ?? NO_FAMILY)
      : groupingField
        ? fieldGroupKey(row, groupingField)
        : set
          ? set.ids.some((id) => row.setsNotUsed?.includes(id))
            ? NOT_USED
            : (entryOf(row.categories, set.ids)?.value ?? NO_VALUE)
          : // A row that belongs to a condition reads in that condition's group.
            `${row.source.scope.id}:${row.hostCondition?.id ?? row.condition.id}`
  const groupWords = new Map<string, TakeoffStatusWord | null>()
  const groupWord = (key: string) => {
    if (!groupWords.size)
      for (const row of rows) {
        const at = groupKeyOf(row)
        groupWords.set(at, conditionStatusWord([groupWords.get(at) ?? null, status(row)]))
      }
    return groupWords.get(key) ?? null
  }
  const built = buildRowModel<TakeoffRow>({
    items: lines,
    id: (row) => row.id,
    columns: [...columns, ...extraColumns],
    values(row) {
      const line = lineValues.get(row.id)
      if (line) return { ...line }
      const values: Record<string, unknown> = { [GROUP_KEY]: groupKeyOf(row) }
      for (const column of specs) values[column.id] = value(row, column)
      // A row belongs to its line, whose dropdown moves them all: it shows once per condition.
      if (sorting) values[FAMILY_COLUMN] = undefined
      return values
    },
    // Its line holds the sum, open or not, so the rows under it count for nothing.
    ...(sorting
      ? {
          indent: (row: TakeoffRow) => (lineValues.has(row.id) ? 0 : 1),
          summary: (row: TakeoffRow) => !lineValues.has(row.id),
        }
      : {}),
    ...((several || grouped) && !sorting && !input.examples
      ? {
          groupBy: [
            {
              key: (values: Readonly<Record<string, unknown>>) => String(values[GROUP_KEY] ?? ''),
              label: (key: string) => {
                const found = grouped
                  ? undefined
                  : setup.conditions.find((entry) => `${entry.scope.id}:${entry.id}` === key)
                if (!found) return key
                return groupWord(key) === 'Not priced' ? `${found.name} · Not priced` : found.name
              },
              order: 'first-seen' as const,
              // A group of one row says it twice already: on its header and on the row.
              loneTotal: false,
            },
          ],
        }
      : {}),
    collapsed: input.collapsed,
    grandTotal: true,
    // A filtered list takes no new row: it would leave the list as it is typed.
    placeholder: !!input.placeholder && !input.overridesOnly,
  })
  const markStatus = (marks: Record<string, GridCellMark>, held: readonly TakeoffRow[]) => {
    const blank = held.find((entry) => entry.blankSizes?.length)
    if (blank) marks[STATUS_COLUMN] = { kind: 'warning', title: blankSizesText(blank) }
    const idle = held.find((entry) => status(entry) === 'Not priced')
    if (idle)
      marks[STATUS_COLUMN] ??= {
        kind: 'title',
        title: idle.priced
          ? 'This bid has no line for it yet.'
          : 'Its condition has no Pricing yet.',
      }
    if (held.some((entry) => status(entry) === 'Other estimate'))
      marks[STATUS_COLUMN] ??= {
        kind: 'title',
        title: 'Priced from a book this bid does not list, so it is another estimate’s.',
      }
  }
  const out = built.map((row): GridRow => {
    if (row.kind !== 'line') return row
    const sheet = sheets.get(row.id)
    if (sheet) {
      const marks: Record<string, GridCellMark> = {}
      markStatus(marks, sheet.rows)
      return {
        ...row,
        marks,
        ...(sheet.rows.length
          ? { expandable: true, expanded: !!input.openLines?.has(row.id) }
          : { muted: true }),
      }
    }
    const entry = byRow.get(row.id)
    if (!entry) return row
    const marks: Record<string, GridCellMark> = {}
    for (const column of specs) {
      const mark = cellMark(entry, column, bid?.rows.get(row.id), system)
      if (mark) marks[column.id] = mark
      const refusal = refused?.get(cellKey(row.id, column.id))
      if (refusal) marks[column.id] = { kind: 'warning', title: refusal }
    }
    if (entry.blankSizes?.length) {
      const warning = { kind: 'warning', title: blankSizesText(entry) } as const
      for (const column of specs)
        if (
          (column.of === 'input' &&
            entry.blankSizes.some(
              ({ fieldId }) => fieldId && column.input.ids.includes(fieldId),
            )) ||
          (column.of === 'field' &&
            entry.blankSizes.some(({ fieldId }) => fieldId && column.field.ids.includes(fieldId)))
        )
          marks[column.id] ??= warning
    }
    markStatus(marks, [entry])
    if (entry.readOnly) marks[SOURCE_COLUMN] = { kind: 'warning', title: entry.readOnly.message }
    else if (entry.unconfirmed)
      marks[SOURCE_COLUMN] = {
        kind: 'warning',
        title: 'This markup could not be aligned onto the sheet’s current revision.',
      }
    return { ...row, marks, ...(entry.readOnly ? { dimmed: true } : {}) }
  })
  return {
    columns,
    extraColumns,
    frozen,
    rows: out,
    specs: new Map(specs.map((c) => [c.id, c])),
    byRow,
    system,
    calculatedCounts: {
      shown: shown.filter(isCalculated).length,
      total: specs.filter(isCalculated).length,
    },
    groupChoices: sorting
      ? [{ id: 'condition', group: 'condition' as const, label: 'Condition' }]
      : [
          ...(several
            ? [{ id: 'condition', group: 'condition' as const, label: 'Condition' }]
            : []),
          ...(rows.some((row) => row.family)
            ? [{ id: 'family', group: 'family' as const, label: 'Family' }]
            : []),
          ...(setup.fields ? [] : setup.sets).map((entry) => ({
            id: `set:${entry.key}`,
            group: { set: entry.key },
            label: entry.name,
          })),
          // F20: a choice field groups the rows by its value.
          ...(setup.fields ?? [])
            .filter((entry) => entry.kind === 'choice' && !entry.hidden)
            .map((entry) => ({
              id: `field:${entry.key}`,
              group: { field: entry.key },
              label: entry.name,
            })),
        ],
    familyCells,
    conditionLines: lineValues,
    status,
    workItemsHidden: workItemSpecs.length - workItemsShown,
    workItemMenu: workItemMenuOrder(
      workItemSpecs.map(
        (column): WorkbookWorkItemEntry => ({
          columnId: column.id,
          key: column.field.key,
          name: column.field.name,
          ...(column.unit ? { unit: column.unit } : {}),
          total: column.total,
          shownTotal: fieldShown(column.total, column.quantity, system),
          shown: shownIds.has(column.id),
          pricedBy: column.pricedBy,
        }),
      ),
    ),
  }
}

/** The condition a pick on row `rowId` moves; null with none, or a Default's. */
export function familyCellTarget(
  grid: Pick<WorkbookGrid, 'familyCells'>,
  rowId: string,
): { scopeId: string; conditionId: string } | null {
  const cell = grid.familyCells.get(rowId)
  return cell && !cell.seeded ? { scopeId: cell.scopeId, conditionId: cell.conditionId } : null
}

/** The dot on a value set over another. */
function cellMark(
  row: TakeoffRow,
  column: WorkbookColumn,
  bid: TakeoffRowBid | undefined,
  system: UnitSystem,
): GridCellMark | null {
  if (column.of === 'variable') {
    const typed = bid?.overrides[column.variableId]
    return typed
      ? {
          kind: 'override',
          title: `For this bid only${typed.reason ? `: ${typed.reason}` : ''}. Clear the cell to follow the takeoff.`,
        }
      : null
  }
  if (column.of === 'workItem') return workItemCellMark(row, column, system)
  if (setNotUsed(row, column))
    return { kind: 'off', title: `${column.header} is not used by this family` }
  if (column.of === 'field') return fieldCellMark(row, column, system)
  const held = valueEntry(row, column)
  if (!held) return null
  if (held.origin === 'corrected') {
    const measured =
      typeof held.measured === 'number' && column.of === 'measure'
        ? `${Number(shownValue(held.measured, column.quantity, system).toFixed(3))}${column.unit ? ` ${column.unit}` : ''}`
        : null
    return {
      kind: 'override',
      title: `Corrected${held.reason ? `: ${held.reason}` : ''}. ${measured === null ? 'The drawing has no value.' : `The drawing reads ${measured}.`} Clear the cell to follow the drawing.`,
    }
  }
  if (held.origin === 'row' && column.of !== 'measure' && row.source.kind === 'measured')
    return { kind: 'override', title: 'Set on this row. Clear the cell to take the default.' }
  if (held.overFamily)
    return { kind: 'override', title: 'Set on this condition, over the family’s value.' }
  return null
}

/**
 * A field cell's mark, for a corner of the cell (F26, F29): the grid's own mark with `source` saying
 * which, drawn and clicked by the grid. The dot is `override`; the others are `title`, with their
 * words as its tooltip.
 */
export type WorkbookCellMark = GridCellMark

/**
 * A field cell's mark (F5, F6, F26, F32): the error of a formula that cannot run, Mixed with each
 * part's value and its source, the lock with why (F23), the override dot on a value by hand or on
 * the items with what Reset goes back to, the zone or view icon, or ƒ. A plain default has none.
 */
function fieldCellMark(
  row: TakeoffRow,
  column: FieldColumn,
  system: UnitSystem,
): WorkbookCellMark | null {
  const cell = rowFieldCell(row.fields, column.field)
  const locked = fieldLocked(row, column)
  if (!cell) return locked ? { kind: 'title', title: locked, source: 'lock' } : null
  const words = fieldNumberWords(column, system)
  if (cell.error) return { kind: 'warning', title: cell.error }
  const { mark, count } = fieldCellSource(cell)
  if (cell.parts?.length)
    return {
      kind: 'title',
      title: mixedWords(cell, words),
      ...(mark ? { source: mark } : {}),
      ...(count !== undefined ? { sourceCount: count } : {}),
    }
  if (locked) return { kind: 'title', title: locked, source: 'lock' }
  if (!isOwnFieldValue(cell))
    return mark ? { kind: 'title', title: fieldOriginWords(cell), source: mark } : null
  const where = cell.origin === 'item' ? 'Set on its items or segments' : 'Set on this row'
  const below = cell.below
    ? ` Clear the cell to go back to ${fieldValueWords(cell.below.value, words)}${
        cell.below.origin ? ` (${fieldOriginWords({ origin: cell.below.origin })})` : ''
      }.`
    : ' Clear the cell to take the default.'
  return { kind: 'override', title: `${where}.${below}`, source: 'hand' }
}

/**
 * A work item cell's mark (WE7): blank warns, as it gives no estimate line; else what its field's
 * cell would wear (the lock of a read-only field, F23, the formula's mark).
 */
function workItemCellMark(
  row: TakeoffRow,
  column: WorkItemColumn,
  system: UnitSystem,
): WorkbookCellMark | null {
  const cell = rowFieldCell(row.fields, column.field)
  if (column.quantities.get(row.id) === null)
    return {
      kind: 'warning',
      title:
        cell?.error ??
        `${column.field.name} gives no quantity on this row, so the row is in no estimate line.`,
    }
  return cell && !cell.notUsed ? fieldCellMark(row, asFieldColumn(column), system) : null
}

const valueEntry = (
  row: TakeoffRow,
  column: WorkbookColumn,
): TakeoffValue<number | string | TakeoffInputValue> | undefined => {
  if (column.of === 'set') return entryOf(row.categories, column.set.ids)
  if (column.of === 'input') return entryOf(row.inputs, column.input.ids)
  if (column.of === 'measure') return row.measures[column.measure]
  return undefined
}

/** What the formula bar shows of a cell. */
export interface CellOrigin {
  /** "Height (lf)". */
  label: string
  /** The cell as it reads. */
  text: string
  /** The value's origin in words; null for a calculated or label cell. */
  origin: string | null
  /** Over another value: the dot's sentence. */
  over: string | null
  /** WB69: the input whose dot is Reset to family, not a clear of this row's cell. */
  familyInput?: string
  reason?: string
  editable: boolean
  /** Why this cell takes no edit. */
  note?: string
  /** A field cell's source (F26), with what the mark says of it; absent on any other cell. */
  source?: TakeoffFieldCellSource & { label: string; fieldId: string }
  /** A calculator column: its formula, and the same with this row's numbers in it. */
  formula?: { text: string; numbers: string }
}

const FORMULA_SYNTAX = unitFormulaSyntax().syntax

/** A Formula's text on `bid`'s row, with what it reads in it (the plan's click on a cell). */
function formulaOf(
  column: WorkbookColumn,
  bid: TakeoffRowBid | undefined,
): CellOrigin['formula'] | undefined {
  if (column.of === 'measure' && column.formula)
    return { text: column.formula, numbers: column.formula }
  if (column.of !== 'formula') return undefined
  const text = bid ? column.text[bid.lineId] : undefined
  if (text === undefined) return undefined
  const read = bid?.formulas
  const units = bid?.formulaUnits
  const numbers = formulaWithValues(text, FORMULA_SYNTAX, (name) => {
    const key = formulaListKey(name)
    const value = read?.[key]
    const unit = units?.[key]
    return typeof value === 'number' && unit ? { value, unit } : value
  })
  return { text, numbers }
}

/** The formula bar's reading of `columnId` on `row`. */
export function cellOrigin(
  grid: Pick<WorkbookGrid, 'specs' | 'columns' | 'extraColumns' | 'conditionLines' | 'status'>,
  row: TakeoffRow,
  columnId: string,
  bid: TakeoffRowBid | undefined,
  system: UnitSystem = 'imperial',
): CellOrigin | null {
  const column = grid.specs.get(columnId)
  if (!column) return null
  const shown = [...grid.columns, ...grid.extraColumns].find((entry) => entry.id === columnId)
  const textOf = (value: unknown) => (shown ? shown.field.format(value) : String(value ?? ''))
  const line = grid.conditionLines.get(row.id)
  if (line)
    return {
      label: column.header,
      text: textOf(line[columnId]),
      origin: null,
      over: null,
      editable: false,
      note: LINE_NOTE,
    }
  const raw = columnId === STATUS_COLUMN ? grid.status(row) : cellValue(row, column, bid, system)
  const text = textOf(raw)
  const mark = cellMark(row, column, bid, system)
  const held = valueEntry(row, column)
  const editable = takesWrite(row, column, bid)
  const formula = column.of === 'workItem' ? workItemFormula(row, column) : formulaOf(column, bid)
  const source = cellSource(row, column)
  const origin =
    column.of === 'member'
      ? 'Calculated by the bid'
      : column.of === 'formula'
        ? 'Calculated by the assembly'
        : column.of === 'measure' && column.formula
          ? 'Calculated by the condition'
          : column.of === 'variable'
            ? bid?.overrides[column.variableId]
              ? 'Typed for this bid only'
              : 'As the bid uses it'
            : column.of === 'include'
              ? 'This bid’s choice'
              : column.of === 'field'
                ? fieldOrigin(row, column, system)
                : column.of === 'workItem'
                  ? `Worked out by the workbook, with no bid; priced by ${column.pricedByWords === 'No item' ? 'no item yet' : column.pricedByWords}`
                  : held
                    ? ORIGIN_LABELS[held.origin]
                    : null
  return {
    label: column.header,
    text,
    origin,
    over: mark?.kind === 'override' ? mark.title : null,
    ...(held?.overFamily && column.of === 'input'
      ? { familyInput: idOn(row.inputs, column.input.ids) }
      : {}),
    ...(held?.reason ? { reason: held.reason } : {}),
    editable,
    ...(formula ? { formula } : {}),
    ...(source ? { source } : {}),
    ...(row.readOnly
      ? { note: row.readOnly.message }
      : !editable && column.of === 'measure'
        ? { note: 'Width belongs to the condition.' }
        : setNotUsed(row, column)
          ? { note: `${column.header} is not used by this family.` }
          : fieldLocked(row, column)
            ? { note: fieldLocked(row, column) }
            : column.of === 'workItem'
              ? { note: WORK_ITEM_NOTE }
              : {}),
  }
}

/** Why a work item's cell takes no value (F23: worked out from its formula). */
const WORK_ITEM_NOTE = 'A work item is worked out from its formula, so its cells take no value.'

/** A work item cell's formula, as the row's cell of its field holds it. */
function workItemFormula(row: TakeoffRow, column: WorkItemColumn): CellOrigin['formula'] {
  const text = rowFieldCell(row.fields, column.field)?.formula
  return text === undefined ? undefined : { text, numbers: text }
}

/** A field cell's source for the bar's mark (F26, F29); Repeat and a cell of no value have none. */
function cellSource(row: TakeoffRow, column: WorkbookColumn): CellOrigin['source'] {
  if (column.of !== 'field' || column.field.repeat) return undefined
  const cell = rowFieldCell(row.fields, column.field)
  const fieldId = rowFieldId(row.fields, column.field)
  if (!cell || cell.notUsed || !fieldId) return undefined
  const source = fieldCellSource(cell)
  const words =
    source.count !== undefined
      ? `${source.count} sources`
      : (cell.readOnly ?? fieldOriginWords(cell))
  return { ...source, fieldId, label: `${column.field.name}: ${words}` }
}

/**
 * The chain of `columnId`'s cell on `row`, for the source mark's card (F27); null where it is not a
 * field's. `read`: the port's levels, once on hand; without it, what the cell itself knows.
 */
export function fieldCellChain(
  grid: Pick<WorkbookGrid, 'specs' | 'system'>,
  row: TakeoffRow,
  columnId: string,
  read: TakeoffFieldChain | null,
  links?: TakeoffFieldChainLinks,
) {
  const column = grid.specs.get(columnId)
  if (column?.of !== 'field' && column?.of !== 'workItem') return null
  const cell = rowFieldCell(row.fields, column.field)
  return cell ? fieldChainView(cell, read, fieldNumberWords(column, grid.system), links) : null
}

/**
 * A field cell's origin for the formula bar (F5, F7): "From zone Podium", "Set on this row", with
 * the value below it, which Reset would show.
 */
function fieldOrigin(row: TakeoffRow, column: FieldColumn, system: UnitSystem): string | null {
  const cell = rowFieldCell(row.fields, column.field)
  if (column.field.repeat && !cell) return row.repeat !== undefined ? 'Repeat' : null
  if (!cell) return null
  const words = fieldNumberWords(column, system)
  if (cell.notUsed) return `${column.field.name} is not used by this family`
  if (cell.parts?.length) return mixedWords(cell, words)
  const below = cell.below
    ? ` · below: ${fieldValueWords(cell.below.value, words)}${
        cell.below.origin ? ` (${fieldOriginWords({ origin: cell.below.origin })})` : ''
      }`
    : ''
  return `${fieldOriginWords(cell)}${below}`
}

/** Whether a cell of the grid takes an edit. */
export function workbookCellEditable(
  grid: WorkbookGrid,
  gridRow: GridRow,
  columnId: string,
  bid: TakeoffRowBid | undefined,
): boolean {
  if (gridRow.kind === 'placeholder') {
    const column = grid.specs.get(columnId)
    return (
      (column?.of === 'measure' && !column.rowsTotal) ||
      column?.of === 'input' ||
      column?.of === 'set' ||
      (column?.of === 'field' && !column.field.readOnly && column.field.kind !== 'rows')
    )
  }
  const row = gridRow.kind === 'line' ? grid.byRow.get(gridRow.id) : undefined
  const column = grid.specs.get(columnId)
  if (column?.of === 'family')
    return grid.conditionLines.has(gridRow.id) && !!familyCellTarget(grid, gridRow.id)
  return !!row && !!column && takesWrite(row, column, bid)
}

/** The row of a hand row just added, before the reader has it: enough to write its cells. */
export const newHandRow = (
  projectId: string,
  handRowId: string,
  condition: TakeoffElementSetup['conditions'][number],
): TakeoffRow => ({
  id: `hand:${handRowId}`,
  projectId,
  source: { kind: 'hand', handRowId, scope: condition.scope },
  label: 'Hand row',
  condition: { id: condition.id, name: condition.name, kind: condition.kind },
  status: 'hand',
  priced: condition.priced,
  categories: {},
  measures: {},
  inputs: {},
})

/** `cellWrite` of a cell of `grid`: what is typed is in the units the cell shows. */
export function gridCellWrite(
  grid: Pick<WorkbookGrid, 'specs' | 'system'>,
  row: TakeoffRow,
  columnId: string,
  typed: unknown,
  bidId: string | null,
): ReturnType<typeof cellWrite> {
  const column = grid.specs.get(columnId)
  return column ? cellWrite(row, column, typed, bidId, grid.system) : null
}

/** The port's field and value of a typed cell, or null when the column takes none. */
export function cellWrite(
  row: TakeoffRow,
  column: WorkbookColumn,
  typed: unknown,
  bidId: string | null,
  system: UnitSystem = 'imperial',
): { field: TakeoffField; value: TakeoffWriteValue; scope: TakeoffWriteScope } | null {
  const takeoff: TakeoffWriteScope = { scope: 'takeoff' }
  const text = typed === '' ? null : (typed as TakeoffWriteValue)
  switch (column.of) {
    case 'set': {
      if (setNotUsed(row, column)) return null
      const setId = idOn(row.categories, column.set.ids) ?? column.set.ids[0]
      return setId ? { field: { kind: 'category', setId }, value: text, scope: takeoff } : null
    }
    case 'input': {
      const fieldId = idOn(row.inputs, column.input.ids) ?? column.input.ids[0]
      if (!fieldId) return null
      const length = column.input.kind === 'length' && typeof text === 'number'
      const value = !length
        ? text
        : column.length
          ? (text * column.length.metres) / M_PER_MM
          : storedValue(text, 'length', system)
      return { field: { kind: 'input', fieldId }, value, scope: takeoff }
    }
    case 'measure': {
      const value =
        typeof text === 'number' ? storedValue(text, column.quantity, system) : (text ?? null)
      const size = column.size ? SIZES[column.size] : undefined
      if (size && row.source.kind === 'measured')
        return { field: { kind: 'size', size }, value, scope: takeoff }
      return { field: { kind: 'measure', measure: column.measure }, value, scope: takeoff }
    }
    case 'field': {
      // F5: a value by hand; empty is Reset, one level down. Mixed typed back changes nothing.
      // F23: a read-only field takes nothing, a paste or a fill over it included.
      if (setNotUsed(row, column) || fieldLocked(row, column) || typed === FIELD_MIXED) return null
      const fieldId = rowFieldId(row.fields, column.field)
      if (!fieldId) return null
      const value =
        typeof text === 'number' && column.quantity !== 'number'
          ? storedValue(text, column.quantity, system)
          : text
      return { field: { kind: 'field', fieldId }, value, scope: takeoff }
    }
    case 'include':
      return bidId
        ? { field: { kind: 'include' }, value: text, scope: { scope: 'bid', bidId } }
        : null
    case 'variable':
      return bidId
        ? {
            field: { kind: 'variable', variableId: column.variableId },
            value: text,
            scope: { scope: 'bid', bidId },
          }
        : null
    default:
      return null
  }
}
