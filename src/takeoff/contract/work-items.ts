/**
 * Work items read from the workbook's rows with no bid. A work item is a number field of the book's
 * list whose default is a formula, with a price (`TakeoffWorkItem`). Its value per row already
 * exists: the condition formula gives it as a measure of the field's name, summed over the row's
 * parts, with Repeat, multipliers and corrections applied. So this module only reads: each row's
 * quantity, its Split lines by values and the element its cost sits under, and the item's total.
 * `WE-1b` builds the workbook's columns, totals and Summary block on it; `WE-2` plans estimate
 * lines on it.
 *
 * Pure, and imports only other `contract/` files.
 */
import type { TakeoffTemplateId, TakeoffFieldValue } from './fields'
import type { TakeoffRow, TakeoffRowField, TakeoffRowId } from './row'

/** `TakeoffWorkItem` in the scope's own ids (a project copy's), as the port gives it. */
export interface TakeoffWorkItemOnRows {
  pricedBy?: {
    kind: 'item' | 'table'
    bookId?: string
    recordId: string
    name: string
    /** WE7: an item's name (its description), where the book was read (`withPricedByNames`). */
    label?: string
    /** WE7: a table's axes by name ("Mix"), where the book was read. */
    by?: string
  }
  splitLinesBy?: readonly string[]
  costUnder?: {
    field: string
    hosts: Readonly<Record<string, string>>
    /**
     * WE30: the Cost under field's choice ids by name, as the scope holds them (`elementFields`
     * fills it), since a row holds a choice by its name and `hosts` is keyed by id. Absent: none read.
     */
    choiceIds?: Readonly<Record<string, string>>
  }
}

/** A work item as the workbook reads it: a field of the port's list carrying `workItem`, across scopes. */
export interface TakeoffWorkItemField {
  /** The field's id in each scope (a tab can span PDFs). */
  fieldIds: readonly string[]
  templateId?: TakeoffTemplateId
  name: string
  /** What its number measures (base mm, mm², mm³, count) or `number` as written in `unit`. */
  quantity: 'length' | 'area' | 'volume' | 'count' | 'number'
  unit?: string
  workItem: TakeoffWorkItemOnRows
  /**
   * The same field's id in every scope, by the id `workItem` names it by (its Split lines by fields and
   * Cost under's field): a tab can span PDFs whose copies of one book field have different ids, and a
   * row holds its cells by its own scope's. Absent: each id is read as it is (`workItemFieldsOf` fills it).
   */
  fieldAliases?: Readonly<Record<string, readonly string[]>>
}

/** One row's part of a work item (WE20: always a sum over rows). */
export interface TakeoffWorkItemRow {
  rowId: TakeoffRowId
  conditionId: string
  /** The row's quantity in the field's stored number (see `quantity`); never 0 (WE27). */
  quantity: number
  /** Split lines by: each field's value on the row by field id, null "(No value)". */
  splitValues: Readonly<Record<string, string | null>>
  /** WE30: the element (`TakeoffElement.id`) the row's cost sits under. */
  costUnder: string
  /**
   * WE30: the Built on value `costUnder` is the host of, when it is a host's: the Cost under
   * field's id as the row holds it (`TakeoffWorkItemOnRows.costUnder.field`) and the choice's name.
   * Absent: the row's cost sits under its own element.
   */
  costUnderHost?: { fieldId: string; choice: string }
  /** The row's field cells, for a table's axes and tags (`readLookupTable` in `WE-2`), by field id. */
  fields: NonNullable<TakeoffRow['fields']>
}

export interface TakeoffWorkItemRows {
  item: TakeoffWorkItemField
  /** Rows with a quantity other than 0, in the order given. */
  rows: readonly TakeoffWorkItemRow[]
  /** Rows the formula left blank (a required size blank, WB77, or an error): no line, and `WE-2`'s Issue. */
  blank: readonly TakeoffRowId[]
  /** Sum of `rows`' quantities. 0: no estimate line (WE27). */
  total: number
}

/**
 * Where `takeoffWorkItemRows` puts each row's cost (WE30). `elementId` is the tab's element, the
 * fallback. `elementOf` answers the element of the row's own family when a tab holds more than one
 * (Footings, Slabs, Decks, "cost under this tab" is the family's element); null or absent:
 * `elementId`. `hostOf` answers a row's Built on host element for an item with `costUnder`, or null
 * (no value, a choice not mapped), which falls back to the row's own element.
 */
export interface TakeoffWorkItemRowsOptions {
  elementId: string
  elementOf?: (row: TakeoffRow) => string | null
  hostOf?: (row: TakeoffRow, item: TakeoffWorkItemField) => string | null
}

const EMPTY_FIELDS: NonNullable<TakeoffRow['fields']> = Object.freeze({})

const fold = (name: string) => name.trim().toLowerCase()

/** The row's measure named `name`: exactly, else case-insensitively (measures read by name). */
function measureOf(row: TakeoffRow, name: string) {
  const exact = row.measures[name]
  if (exact) return exact
  const key = fold(name)
  for (const [held, value] of Object.entries(row.measures)) if (fold(held) === key) return value
  return undefined
}

/** The row's cell of the item's field, in whichever scope's id the row holds it. */
function cellOf(row: TakeoffRow, fieldIds: readonly string[]): TakeoffRowField | undefined {
  for (const fieldId of fieldIds) {
    const cell = row.fields?.[fieldId]
    if (cell) return cell
  }
  return undefined
}

/**
 * A row's quantity of `item`: the measure of its name (the sum the totals use), else the field cell's
 * single value. `blank`: the formula gave nothing where the field reaches the row. `none`: the field
 * does not reach the row at all (no measure and no cell, or `notUsed`).
 */
function rowQuantity(row: TakeoffRow, item: TakeoffWorkItemField): number | 'blank' | 'none' {
  // A row whose host condition is gone prices nothing, neither its deduction nor its own.
  if (row.hostGone) return 'none'
  const measure = measureOf(row, item.name)
  if (measure) {
    const value = measure.value
    return typeof value === 'number' && Number.isFinite(value) ? value : 'blank'
  }
  const cell = cellOf(row, item.fieldIds)
  if (!cell || cell.notUsed) return 'none'
  if (cell.error) return 'blank'
  const value = cell.value
  return typeof value === 'number' && Number.isFinite(value) ? value : 'blank'
}

/** A cell's value as a split key's part: a choice's name, several joined, else "(No value)". */
function splitValueOf(value: TakeoffFieldValue | null | undefined): string | null {
  if (typeof value === 'string') return value.trim() ? value : null
  if (Array.isArray(value)) {
    const names = value.filter((name): name is string => typeof name === 'string' && !!name)
    return names.length ? names.join(', ') : null
  }
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  return null
}

/** The ids `fieldId` goes by in every scope (`TakeoffWorkItemField.fieldAliases`), itself first. */
function idsOf(item: Pick<TakeoffWorkItemField, 'fieldAliases'>, fieldId: string): string[] {
  return [fieldId, ...(item.fieldAliases?.[fieldId] ?? []).filter((id) => id !== fieldId)]
}

/** The row's raw value of field `fieldId` in any scope's id, from its cells or its categories. */
function rawValueOf(
  row: TakeoffRow,
  item: Pick<TakeoffWorkItemField, 'fieldAliases'>,
  fieldId: string,
): TakeoffFieldValue | null | undefined {
  const ids = idsOf(item, fieldId)
  for (const id of ids) {
    const cell = row.fields?.[id]
    if (cell) return cell.value
  }
  // An older source holds a choice field's value as a category.
  for (const id of ids) {
    const held = row.categories[id]
    if (held) return held.value
  }
  return undefined
}

/** The row's value of field `fieldId` as a split key's part. */
const rowValueOf = (row: TakeoffRow, item: TakeoffWorkItemField, fieldId: string) =>
  splitValueOf(rawValueOf(row, item, fieldId))

/**
 * Each work item's rows and total on one tab, with no bid (WE7, WE10, WE27). The quantity is
 * `row.measures[item.name]` (the condition formula's measure, corrections included), else the field
 * cell's single value; 0 and blank give nothing, blank rows are listed. A row's cost sits under its
 * Built on host when the item has `costUnder` and `hostOf` answers one, else under its own element
 * (`elementOf`, else `elementId`).
 */
export function takeoffWorkItemRows(
  items: readonly TakeoffWorkItemField[],
  rows: readonly TakeoffRow[],
  options: TakeoffWorkItemRowsOptions,
): TakeoffWorkItemRows[] {
  const ownElement = new Map<TakeoffRowId, string>()
  const elementOfRow = (row: TakeoffRow) => {
    let held = ownElement.get(row.id)
    if (held === undefined) {
      held = options.elementOf?.(row) ?? options.elementId
      ownElement.set(row.id, held)
    }
    return held
  }
  // WE36: a hosted row splits with its host condition's rows (the first of them on the tab, by
  // condition and not by physical wall, as its work items read), where it holds no value of its own,
  // so its deduction lands on its host's line.
  const hostRows = new Map<string, TakeoffRow>()
  for (const row of rows)
    if (!row.hostCondition && !hostRows.has(row.condition.id)) hostRows.set(row.condition.id, row)
  const splitValueOfRow = (row: TakeoffRow, item: TakeoffWorkItemField, fieldId: string) => {
    const own = rowValueOf(row, item, fieldId)
    if (own !== null || !row.hostCondition) return own
    const host = hostRows.get(row.hostCondition.id)
    return host ? rowValueOf(host, item, fieldId) : own
  }
  return items.map((item) => {
    const out: TakeoffWorkItemRow[] = []
    const blank: TakeoffRowId[] = []
    let total = 0
    for (const row of rows) {
      const quantity = rowQuantity(row, item)
      if (quantity === 'none') continue
      if (quantity === 'blank') {
        blank.push(row.id)
        continue
      }
      if (quantity === 0) continue
      const splitValues = Object.fromEntries(
        (item.workItem.splitLinesBy ?? []).map((fieldId) => [
          fieldId,
          splitValueOfRow(row, item, fieldId),
        ]),
      )
      const under = item.workItem.costUnder
      const host = under ? (options.hostOf?.(row, item) ?? null) : null
      const choice = host && under ? rawValueOf(row, item, under.field) : undefined
      out.push({
        rowId: row.id,
        conditionId: row.condition.id,
        quantity,
        splitValues,
        costUnder: host ?? elementOfRow(row),
        ...(under && typeof choice === 'string' && choice.trim()
          ? { costUnderHost: { fieldId: under.field, choice } }
          : {}),
        fields: row.fields ?? EMPTY_FIELDS,
      })
      total += quantity
    }
    return { item, rows: out, blank, total }
  })
}

/** The split key of a row: its Split lines by values in the item's order (`WE-2` groups lines by it). */
export function workItemSplitKey(row: TakeoffWorkItemRow, item: TakeoffWorkItemField): string {
  return JSON.stringify(
    (item.workItem.splitLinesBy ?? []).map((fieldId) => row.splitValues[fieldId] ?? null),
  )
}

/**
 * The host element of `row` by the item's `costUnder` (a choice name read through `choiceIdOf`, by
 * default the field's own `choiceIds`), else null.
 */
export function workItemHostOf(
  row: TakeoffRow,
  item: TakeoffWorkItemField,
  choiceIdOf: (fieldId: string, choiceName: string) => string | undefined = (_field, name) =>
    item.workItem.costUnder?.choiceIds?.[name],
): string | null {
  const under = item.workItem.costUnder
  if (!under) return null
  const value = rawValueOf(row, item, under.field)
  if (typeof value !== 'string' || !value.trim()) return null
  const choiceId = choiceIdOf(under.field, value)
  const host = choiceId === undefined ? undefined : under.hosts[choiceId]
  return host?.trim() ? host : null
}

/**
 * What `workItemsReaching` reads of a field: the port's field (`AgentTakeoffField`) has this shape,
 * so the contract needs no import of the port.
 */
export interface TakeoffWorkItemReach {
  /** Used by: the families it reaches; absent or empty: every family. */
  usedBy?: readonly string[]
  /** WE21: present on a work item; `pricedBy` what prices it. */
  workItem?: { pricedBy?: unknown }
}

/**
 * WE23: the fields of `fields` carrying `workItem` that reach a row (or condition) reading in
 * `families` (its folder chain's ids, `conditionFamilyIds`; Used by, U1: none listed reaches every
 * family). In the list's order.
 */
export function workItemsReaching<T extends TakeoffWorkItemReach>(
  fields: readonly T[],
  families: readonly string[],
): T[] {
  return fields.filter(
    (field) =>
      field.workItem !== undefined &&
      (!field.usedBy?.length || field.usedBy.some((id) => families.includes(id))),
  )
}

/**
 * WE23 (replacing "has a pricing"): a row (or condition) is priced when one of the work items
 * reaching it (`workItemsReaching`) has Priced by.
 */
export const pricedByWorkItems = (
  fields: readonly TakeoffWorkItemReach[],
  families: readonly string[],
): boolean =>
  workItemsReaching(fields, families).some((field) => field.workItem?.pricedBy !== undefined)
