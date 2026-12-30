/**
 * The Summary's sums (the summary block): pure functions from the aggregate answers to what the
 * block, the Summary tab and a saved table show. No row reaches here and nothing names a trade:
 * names and units are the company's records.
 *
 * - **The block** (the only block since `WE-5d`): `workItemFieldBlock` lists the tab's work items
 *   (fields with Priced by) with a quantity, spread over one category set's values as
 *   `measureBlock` spreads measures, each with its Priced by and whether its column is hidden;
 *   those with none are counted in `hidden`. What no value holds reads "(No value)", since Unsorted
 *   means only no family (WB56).
 * - **Saved tables** add one value by rows and a column set: a work item from a bid's cells, or a
 *   measure from the takeoff's category totals. A work item that is a field reads as the measure of
 *   its name, with no bid.
 * - **"Not started"** (WB26): the Summary lists elements with rows, plus a count of those without.
 *
 * A work item on another element's code (WB45) belongs here to the element that owns it, as any
 * other: the host tab's read-only line is `host-lines.ts`'s, and no sum here reads it.
 */
import { conditionKey } from './contract/row-status'
import type { EstimateWorkItems } from '../shell/estimate-link'
import { findEstimatingUnit, TAKEOFF_QUANTITY_UNITS, takeoffValueInUnit } from '../units/estimating'
import {
  TAKEOFF_UNSORTED_ELEMENT,
  type TakeoffElement,
  type TakeoffMeasureTotal,
} from './contract/reader'
import type { TakeoffTemplateAxis, TakeoffTemplateTable } from './contract/template'
import type { TakeoffWorkItemField } from './contract/work-items'
import { workItemPricedBy } from './work-item-columns'
import { sameName, type TakeoffUnitSystem } from './workbook-setup'

/** The word of a row or column with no value, as the takeoff shows it. */
export const NO_VALUE_LABEL = '(No value)'

/** Below this share of a total, a difference is arithmetic. */
const TOLERANCE = 1e-6

const closeToZero = (difference: number, total: number) =>
  Math.abs(difference) <= TOLERANCE * Math.max(1, Math.abs(total))

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })

/** One condition's objects in one value of a set, in every scope summed. */
export interface TakeoffCategoryTotal {
  scopeId: string
  conditionId: string
  value: string | null
  rowCount: number
  measures: readonly TakeoffMeasureTotal[]
  /** WE36: its work items as its rows read them (`TakeoffElement.workItems`). */
  workItems?: readonly TakeoffMeasureTotal[]
}

/**
 * WE36: what a work item is read from: `workItems` (its sum as the rows read it, a hosted row's
 * worked out on its host's tab: the sum the estimate line gets) over `measures` of the same name,
 * then the rest of `measures` (a hand row's typed measure).
 */
export function workItemMeasures(
  workItems: readonly TakeoffMeasureTotal[] | undefined,
  measures: readonly TakeoffMeasureTotal[],
): readonly TakeoffMeasureTotal[] {
  if (!workItems?.length) return measures
  return [
    ...workItems,
    ...measures.filter((measure) => !workItems.some((item) => sameName(item.name, measure.name))),
  ]
}

/** The takeoff by condition and one set's values, from `query.group` (hand rows added). */
export interface TakeoffCategoryTotals {
  setName: string
  revision: string
  values: readonly string[]
  rows: readonly TakeoffCategoryTotal[]
  /** Corrected values not in these sums: they sit on rows, and a sum holds what is drawn. */
  corrections: number
}

/** The conditions an element holds, as keys (null: every condition). */
export type ConditionFilter = ReadonlySet<string> | null

export { conditionKey }

export const conditionsOfElement = (element: Pick<TakeoffElement, 'selector'>): Set<string> =>
  new Set(
    element.selector.conditions.map(({ scopeId, conditionId }) =>
      conditionKey(scopeId, conditionId),
    ),
  )

/** One line of the block. */
export interface SummaryBlockRow {
  id: string
  code?: string
  name: string
  unit: string
  /** By value name. */
  cells: Readonly<Record<string, number>>
  total: number
  /** Of `total`, what no value holds: "(No value)"; about 0 when the categories add up. */
  noValue: number
  adds: boolean
  /** WE7: a work item's Priced by: the item's code, "Table by Mix" or "No item". */
  pricedBy?: string
  /** WE34: a work item listed for its quantity while its column waits in Columns. */
  hiddenColumn?: true
}

export interface SummaryBlock {
  /** The set spread over; null: none, and every row is one total. */
  setName: string | null
  columns: readonly string[]
  rows: readonly SummaryBlockRow[]
  /** Work items with nothing on this job. */
  hidden: number
  /** Work items with something, left out of the block (the tab's default or the person's). */
  leftOut?: number
}

const rowOf = (
  fields: Pick<SummaryBlockRow, 'id' | 'code' | 'name' | 'unit'>,
  cells: Record<string, number>,
  total: number,
): SummaryBlockRow => {
  const sorted = Object.values(cells).reduce((sum, value) => sum + value, 0)
  const noValue = total - sorted
  return { ...fields, cells, total, noValue, adds: closeToZero(noValue, total) }
}

/** Whether a condition is in `filter` (none: every one). */
export const inFilter = (
  filter: ConditionFilter,
  scopeId: string | null,
  conditionId: string | null,
) => !filter || filter.has(conditionKey(scopeId, conditionId))

/** A measure's unit word and the value in it, in `system`; a plain number stays as it is, in its unit. */
export function measureDisplay(
  measure: Pick<TakeoffMeasureTotal, 'quantity' | 'value' | 'unit'>,
  system: TakeoffUnitSystem,
): { value: number | null; unit: string } {
  // A work item's plain number keeps its own unit: a saved table on one says "ea".
  if (measure.quantity === 'number') return { value: measure.value, unit: measure.unit ?? '' }
  const entry = TAKEOFF_QUANTITY_UNITS[measure.quantity]
  const unit = entry[system ?? 'imperial']
  const known = findEstimatingUnit(unit)
  if (measure.value === null || !known) return { value: measure.value, unit }
  return {
    value: takeoffValueInUnit(measure.value, measure.quantity, known) ?? measure.value,
    unit,
  }
}

/**
 * The drawn measures of `wholes` (an element's totals) over `totals`' values: the bridge before a
 * bid exists. What the check reads is the element's whole against its parts by value.
 */
export function measureBlock(
  totals: TakeoffCategoryTotals | null,
  filter: ConditionFilter,
  wholes: readonly TakeoffMeasureTotal[],
  system: TakeoffUnitSystem,
): SummaryBlock {
  const columns = new Set<string>()
  const rows: SummaryBlockRow[] = []
  for (const whole of wholes) {
    const { value: total, unit } = measureDisplay(whole, system)
    if (!total) continue
    const cells: Record<string, number> = {}
    if (totals) {
      for (const row of totals.rows) {
        if (!row.value || !inFilter(filter, row.scopeId, row.conditionId)) continue
        const measure = row.measures.find((entry) => sameName(entry.name, whole.name))
        const value = measure && measureDisplay(measure, system).value
        if (value) cells[row.value] = (cells[row.value] ?? 0) + value
      }
    } else cells[''] = total
    for (const value of Object.keys(cells)) if (value) columns.add(value)
    rows.push(rowOf({ id: `measure:${whole.name}`, name: whole.name, unit }, cells, total))
  }
  return {
    setName: totals?.setName ?? null,
    columns: [...columns].sort(collator.compare),
    rows,
    hidden: 0,
  }
}

/** A work item of a tab as the block reads it: the contract's, with whether its column shows. */
export type SummaryWorkItem = Pick<
  TakeoffWorkItemField,
  'name' | 'quantity' | 'unit' | 'workItem'
> & {
  templateId?: string
  /** WE34: its column shows on the tab; false: "· hidden column". Absent: shown. */
  columnShown?: boolean
  /** The table's axes by name ("Mix") where it is priced by a table whose record is known. */
  tableBy?: string
}

/**
 * The tab's work items with no bid (WE7, WE34): one row each with a quantity, its total the element's
 * measure of its name (`wholes`, the sum of its rows' quantities, `takeoffWorkItemRows`' `total`:
 * pass `workItemMeasures(element.workItems, element.totals)`, so a hosted row counts as on its
 * host's tab, WE36) spread over `totals`' values (each row's `workItems` first) as `measureBlock`
 * spreads a measure, in its unit (a plain number in the
 * work item's own). Those with no quantity are left out and counted in `hidden`; `showAll` lists them
 * too, at 0. A work item whose column is hidden is listed all the same (`hiddenColumn`).
 */
export function workItemFieldBlock(
  totals: TakeoffCategoryTotals | null,
  filter: ConditionFilter,
  wholes: readonly TakeoffMeasureTotal[],
  items: readonly SummaryWorkItem[],
  system: TakeoffUnitSystem,
  options: { showAll?: boolean } = {},
): SummaryBlock {
  const columns = new Set<string>()
  const rows: SummaryBlockRow[] = []
  let hidden = 0
  const display = (measure: Pick<TakeoffMeasureTotal, 'quantity' | 'value'>, unit: string) => {
    const shown = measureDisplay(measure, system)
    return measure.quantity === 'number' ? { value: shown.value, unit } : shown
  }
  for (const item of items) {
    const whole = wholes.find((entry) => sameName(entry.name, item.name))
    const { value, unit } = display(
      { quantity: whole?.quantity ?? item.quantity, value: whole?.value ?? null },
      item.unit ?? '',
    )
    const total = value ?? 0
    const none = closeToZero(total, 0)
    if (none) hidden++
    if (none && !options.showAll) continue
    const cells: Record<string, number> = {}
    if (totals) {
      for (const row of totals.rows) {
        if (!row.value || !inFilter(filter, row.scopeId, row.conditionId)) continue
        const measure = workItemMeasures(row.workItems, row.measures).find((entry) =>
          sameName(entry.name, item.name),
        )
        const shown = measure && display(measure, unit).value
        if (shown) cells[row.value] = (cells[row.value] ?? 0) + shown
      }
    } else cells[''] = total
    for (const key of Object.keys(cells)) if (key) columns.add(key)
    const id = `workItem:${item.templateId ?? item.name}`
    rows.push({
      ...rowOf({ id, name: item.name, unit }, cells, total),
      pricedBy: workItemPricedBy(item.workItem.pricedBy, item.tableBy).long,
      ...(item.columnShown === false ? { hiddenColumn: true as const } : {}),
    })
  }
  return {
    setName: totals?.setName ?? null,
    columns: [...columns].sort(collator.compare),
    rows,
    hidden,
  }
}

/** The bid's priced amount of each element, and the whole. */
export function pricedByElement(bid: EstimateWorkItems, elements: readonly TakeoffElement[]) {
  const owner = new Map<string, string>()
  for (const element of elements)
    for (const { scopeId, conditionId } of element.selector.conditions)
      if (!owner.has(conditionKey(scopeId, conditionId)))
        owner.set(conditionKey(scopeId, conditionId), element.id)
  const byElement = new Map<string, number>()
  let outside = 0
  for (const item of bid.items)
    for (const entry of item.totals) {
      const id = owner.get(conditionKey(entry.scopeId, entry.conditionId))
      if (id) byElement.set(id, (byElement.get(id) ?? 0) + entry.amount)
      else outside += entry.amount
    }
  const total = [...byElement.values()].reduce((sum, value) => sum + value, outside)
  return { byElement, outside, total }
}

/**
 * How many elements have no rows: a tab that stands in the strip and rail, not started (WB26).
 * Unsorted is no element of the work, so it never counts.
 */
export const notStartedCount = (elements: readonly Pick<TakeoffElement, 'id' | 'rowCount'>[]) =>
  elements.filter(({ id, rowCount }) => rowCount === 0 && id !== TAKEOFF_UNSORTED_ELEMENT).length

/**
 * What the Summary lists: elements with rows, and any the bid still prices, so the listed money adds
 * up to the total (a line can outlive its last markup).
 */
export const elementsShown = <T extends Pick<TakeoffElement, 'id' | 'rowCount'>>(
  elements: readonly T[],
  priced?: ReadonlyMap<string, unknown>,
): T[] => elements.filter((element) => element.rowCount > 0 || priced?.has(element.id))

/** What a saved table shows, or why it has nothing yet. */
export type SavedTableView =
  | { status: 'needs-bid' }
  | { status: 'no-set'; setName: string }
  | { status: 'one-set' }
  | {
      status: 'table'
      unit: string
      columns: readonly string[]
      rows: readonly {
        id: string
        label: string
        cells: Readonly<Record<string, number>>
        total: number
      }[]
    }

type Tally = Map<string, { label: string; cells: Record<string, number>; total: number }>

const tallyAdd = (tally: Tally, label: string, column: string | null, value: number) => {
  const entry = tally.get(label) ?? { label, cells: {}, total: 0 }
  entry.total += value
  if (column !== null) entry.cells[column] = (entry.cells[column] ?? 0) + value
  tally.set(label, entry)
}

const tableView = (tally: Tally, unit: string, columns: ReadonlySet<string>): SavedTableView => ({
  status: 'table',
  unit,
  columns: [...columns].sort(collator.compare),
  rows: [...tally.values()]
    .sort((a, b) => collator.compare(a.label, b.label))
    .map((row) => ({ id: row.label, ...row })),
})

interface TableSources {
  elements: readonly TakeoffElement[]
  /** A condition's name by `conditionKey`. */
  conditionName(scopeId: string | null, conditionId: string | null): string | null
  bid: EstimateWorkItems | null
  /** The takeoff over the table's column set (rows' set for a table by a set with no columns). */
  categories: TakeoffCategoryTotals | null
  system: TakeoffUnitSystem
  /** An axis's name as the project's figures know it (`axisNameIn`). */
  axisName(axis: TakeoffTemplateAxis): string
  /**
   * WE7: the work items that are fields (template id and name): a table on one reads its measure
   * with no bid.
   */
  workItemFields?: readonly { templateId: string; name: string }[]
}

const OTHER_ROWS = 'Not in the takeoff'

/** Elements' labels by id: one a trade shares says its trade, so two never add up as one (WB44). */
function shownLabels(elements: readonly TakeoffElement[]): Map<string, string> {
  const named = new Map<string, number>()
  for (const { label } of elements) named.set(label, (named.get(label) ?? 0) + 1)
  return new Map(
    elements.map(({ id, label, template }) => [
      id,
      (named.get(label) ?? 0) > 1 && template?.trade ? `${label} (${template.trade})` : label,
    ]),
  )
}

const isAxis = (rows: TakeoffTemplateTable['rows']): rows is TakeoffTemplateAxis =>
  rows.kind === 'set'

function rowLabel(
  table: TakeoffTemplateTable,
  sources: TableSources,
  owner: ReadonlyMap<string, string>,
  scopeId: string | null,
  conditionId: string | null,
  values: Readonly<Record<string, string | null>>,
): string {
  if (isAxis(table.rows)) {
    const axis = sources.axisName(table.rows)
    const name = Object.keys(values).find((key) => sameName(key, axis))
    return (name && values[name]) || NO_VALUE_LABEL
  }
  if (table.rows.kind === 'element')
    return owner.get(conditionKey(scopeId, conditionId)) ?? OTHER_ROWS
  return sources.conditionName(scopeId, conditionId) ?? OTHER_ROWS
}

/** Saved table `table` over what is read. */
export function savedTableOf(table: TakeoffTemplateTable, sources: TableSources): SavedTableView {
  const labels = shownLabels(sources.elements)
  const owner = new Map<string, string>()
  for (const element of sources.elements)
    for (const { scopeId, conditionId } of element.selector.conditions)
      if (!owner.has(conditionKey(scopeId, conditionId)))
        owner.set(conditionKey(scopeId, conditionId), labels.get(element.id) ?? element.label)
  const tally: Tally = new Map()
  const columns = new Set<string>()
  const columnName = table.columns ? sources.axisName(table.columns) : null
  const rowSet = isAxis(table.rows) ? sources.axisName(table.rows) : null
  const columnOf = (value: string | null) => {
    if (!columnName) return null
    const column = value ?? NO_VALUE_LABEL
    columns.add(column)
    return column
  }
  // WE7: a work item that is a field is a measure of the rows by its name, so it needs no bid.
  const fieldItem =
    table.value.kind === 'workItem'
      ? sources.workItemFields?.find(
          (field) =>
            table.value.kind === 'workItem' && field.templateId === table.value.workItem.id,
        )
      : undefined
  if (table.value.kind === 'workItem' && !fieldItem) {
    const { bid } = sources
    if (!bid) return { status: 'needs-bid' }
    // By id where the book holds it; a name stays for a table saved with no id that matches.
    const { id, name: workItem } = table.value.workItem
    const byId = bid.items.filter((item) => item.memberId === id || item.key === `item:${id}`)
    const items = byId.length ? byId : bid.items.filter((item) => sameName(item.name, workItem))
    const keys = new Set(items.map((item) => item.key))
    for (const cell of bid.cells) {
      if (!keys.has(cell.itemKey)) continue
      const name = columnName && Object.keys(cell.values).find((key) => sameName(key, columnName))
      tallyAdd(
        tally,
        rowLabel(table, sources, owner, cell.scopeId, cell.conditionId, cell.values),
        columnOf(name ? cell.values[name] : null),
        cell.quantity,
      )
    }
    return tableView(tally, items[0]?.unit ?? '', columns)
  }
  // A measure: one set at a time, since `query.group` is asked for one.
  const measureName = fieldItem
    ? fieldItem.name
    : table.value.kind === 'measure'
      ? table.value.measure
      : ''
  if (rowSet && columnName && !sameName(rowSet, columnName)) return { status: 'one-set' }
  const axis = columnName ?? rowSet
  if (axis && !sources.categories) return { status: 'no-set', setName: axis }
  let unit = ''
  if (sources.categories) {
    for (const row of sources.categories.rows) {
      const measures = fieldItem ? workItemMeasures(row.workItems, row.measures) : row.measures
      const measure = measures.find((entry) => sameName(entry.name, measureName))
      if (!measure) continue
      const shown = measureDisplay(measure, sources.system)
      unit = shown.unit
      tallyAdd(
        tally,
        rowSet
          ? (row.value ?? NO_VALUE_LABEL)
          : rowLabel(table, sources, owner, row.scopeId, row.conditionId, {}),
        columnOf(row.value),
        shown.value ?? 0,
      )
    }
    return tableView(tally, unit, columns)
  }
  for (const element of sources.elements) {
    const measures = fieldItem
      ? workItemMeasures(element.workItems, element.totals)
      : element.totals
    const measure = measures.find((entry) => sameName(entry.name, measureName))
    if (!measure) continue
    const shown = measureDisplay(measure, sources.system)
    unit = shown.unit
    tallyAdd(tally, labels.get(element.id) ?? element.label, null, shown.value ?? 0)
  }
  return tableView(tally, unit, columns)
}

/** The bid's money per element by `setName`'s values: the Summary tab's rows. */
export function amountsByElementAndValue(
  bid: EstimateWorkItems,
  elements: readonly TakeoffElement[],
  setName: string | null,
) {
  const { byElement: totals, outside, total } = pricedByElement(bid, elements)
  const owner = new Map<string, string>()
  for (const element of elements)
    for (const { scopeId, conditionId } of element.selector.conditions)
      if (!owner.has(conditionKey(scopeId, conditionId)))
        owner.set(conditionKey(scopeId, conditionId), element.id)
  const set = setName && bid.sets.find((name) => sameName(name, setName))
  const values = new Set<string>()
  const byElement = new Map<string, { cells: Record<string, number>; total: number }>()
  for (const [id, amount] of totals) byElement.set(id, { cells: {}, total: amount })
  if (set)
    for (const cell of bid.cells) {
      const value = cell.values[set]
      const row = byElement.get(owner.get(conditionKey(cell.scopeId, cell.conditionId)) ?? '')
      if (!value || !row) continue
      values.add(value)
      row.cells[value] = (row.cells[value] ?? 0) + cell.amount
    }
  return { values: [...values].sort(collator.compare), byElement, outside, total }
}
