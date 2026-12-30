/**
 * WE34 in one place (mockup "Work items, the harder cases", screen C): which work item columns show
 * on a tab, and the order of the Columns menu. A column shows when the tab's default shows it or
 * when the work item has a quantity on this job; the rest wait in Columns, those with a quantity
 * first. The Summary block lists every work item with a quantity, shown or not. `WE-1b` owns this
 * file after `WE-1-contract`.
 */
import type { TakeoffTemplate, TakeoffPricedByNames } from './contract/template'
import { fieldsOf, type TemplateBookRecord } from './contract/template-edits'
import type { TakeoffWorkItemPricedBy } from './contract/fields'
import type { TemplateBookTable } from './contract/work-item-edits'

/** WE34: a work item's column shows when the tab's default shows it, or when it has a quantity on this job. */
export const workItemColumnShown = (defaultShown: boolean, total: number): boolean =>
  defaultShown || total !== 0

/** WE34: the Columns menu's order: work items with a quantity first, in the list's order; those with none last. */
export function workItemMenuOrder<T extends { total: number }>(
  items: readonly T[],
): { withQuantity: T[]; none: T[] } {
  const withQuantity: T[] = []
  const none: T[] = []
  for (const item of items) (item.total !== 0 ? withQuantity : none).push(item)
  return { withQuantity, none }
}

/** What a work item's Priced by reads as (mockup screen 1): what `workItemPricedBy` gives. */
export interface WorkItemPricedByWords {
  /** The header's second line: the item's code, "▦ by Mix" (or the table's name), "No item" when unpriced. */
  short: string
  /** The Summary block's and the export's: the code and name, "Table by Mix", or "No item". */
  long: string
}

/** A work item's Priced by as read: `name` the item's code or the table's name, as last read. */
export interface WorkItemPricedByRead {
  kind: 'item' | 'table'
  recordId?: string
  name: string
  /** An item's name (its description), where the book was read. */
  label?: string
  /** A table's axes by name ("Mix", "Shape × Height"), where the book was read. */
  by?: string
}

/** A name as last read, unless it is the record's id or blank: an id is never shown to a person. */
const shownName = (pricedBy: WorkItemPricedByRead): string | null => {
  const name = pricedBy.name.trim()
  return name && name !== pricedBy.recordId ? name : null
}

/**
 * A work item's Priced by in words (WE7, mockup screen 1). `tableBy`: the table's axes by name, where
 * the caller knows the table's record; else `pricedBy.by`. A table with no axes reads by its name,
 * an item by its code (and its name, `long`). What is known only by an id reads "a table" or "an
 * item": never the id.
 */
export function workItemPricedBy(
  pricedBy: WorkItemPricedByRead | undefined,
  tableBy?: string,
): WorkItemPricedByWords {
  if (!pricedBy) return { short: 'No item', long: 'No item' }
  const name = shownName(pricedBy)
  if (pricedBy.kind === 'item') {
    const label = pricedBy.label?.trim()
    if (!name) return { short: label || 'An item', long: label || 'An item' }
    return { short: name, long: label && label !== name ? `${name} ${label}` : name }
  }
  const by = tableBy || pricedBy.by
  if (by) return { short: `▦ by ${by}`, long: `Table by ${by}` }
  return name
    ? { short: `▦ ${name}`, long: `Table ${name}` }
    : { short: '▦ A table', long: 'A table' }
}

/** A table's axes by name from the template's fields: null when one is not a field of it. */
export function tableAxes(
  fieldIds: readonly string[],
  fieldNames: ReadonlyMap<string, string>,
): string | null {
  const names = fieldIds.map((id) => fieldNames.get(id))
  return names.length && names.every((name): name is string => !!name) ? names.join(' × ') : null
}

/**
 * `pricedBy` with the book's names (WE7): a table's name and axes, an item's code and name, from
 * `names` (`TakeoffBookTemplate.pricedByNames`) and the template's field names. A record the book
 * does not have keeps what was last read.
 */
export function withPricedByNames<T extends WorkItemPricedByRead & { recordId: string }>(
  pricedBy: T,
  names: TakeoffPricedByNames | undefined,
  fieldNames: ReadonlyMap<string, string>,
): T {
  if (!names) return pricedBy
  if (pricedBy.kind === 'item') {
    const item = names.items[pricedBy.recordId]
    if (!item) return pricedBy
    return {
      ...pricedBy,
      name: item.code || pricedBy.name,
      ...(item.name ? { label: item.name } : {}),
    }
  }
  const table = names.tables[pricedBy.recordId]
  if (!table) return pricedBy
  const by = tableAxes(table.fields, fieldNames)
  return { ...pricedBy, name: table.name || pricedBy.name, ...(by ? { by } : {}) }
}

/** The template's field names by id, for a table's axes. */
export const templateFieldNames = (template: TakeoffTemplate): Map<string, string> =>
  new Map(fieldsOf(template).map((field) => [field.id, field.name]))

/**
 * WE7: the names of what prices a work item, from the book's records and lookup tables as the
 * template editor holds them (`TemplateBookRecord`, `TemplateBookTable`).
 */
export function pricedByNamesOf(
  records: readonly Pick<TemplateBookRecord, 'id' | 'kind' | 'code' | 'workItems'>[],
  tables: readonly Pick<TemplateBookTable, 'id' | 'name' | 'rowField' | 'colField'>[],
): TakeoffPricedByNames {
  return {
    tables: Object.fromEntries(
      tables.map((table) => [
        table.id,
        { name: table.name, fields: [table.rowField, ...(table.colField ? [table.colField] : [])] },
      ]),
    ),
    items: Object.fromEntries(
      records
        .filter((record) => record.kind === 'item')
        .map((record) => [record.id, { code: record.code, name: record.workItems[0]?.name ?? '' }]),
    ),
  }
}

/** A template field's Priced by as read (`TakeoffWorkItemPricedBy`), for `workItemPricedBy`. */
export const templatePricedBy = (
  pricedBy: TakeoffWorkItemPricedBy,
): WorkItemPricedByRead & { recordId: string } =>
  pricedBy.kind === 'item'
    ? { kind: 'item', recordId: pricedBy.item.id, name: pricedBy.item.name }
    : { kind: 'table', recordId: pricedBy.table.id, name: pricedBy.table.name }

/** A template field's Priced by in words, by the book's names (`names`, the template's field names). */
export const templateWorkItemPricedBy = (
  pricedBy: TakeoffWorkItemPricedBy | undefined,
  names: TakeoffPricedByNames,
  fieldNames: ReadonlyMap<string, string>,
): WorkItemPricedByWords =>
  workItemPricedBy(pricedBy && withPricedByNames(templatePricedBy(pricedBy), names, fieldNames))

/**
 * A work item column's default width: its name on the first line and its Priced by beneath (WE7,
 * mockup screen 1), each fitted at about the header's type size, within 110 to 200 px.
 */
export function workItemColumnWidth(header: string, pricedBy: string): number {
  const fit = Math.max(header.length * 7.2, pricedBy.length * 6) + 24
  return Math.round(Math.min(200, Math.max(110, fit)))
}
