/**
 * A view on the grid: which fields show as columns, the group levels with or without totals, the
 * lines it shows (`where`) and their order. The shape is the estimate schema's `View`
 * (`src/estimator/model/estimate.ts`) so a saved view passes in as it is, plus what the schema
 * leaves to the session (`sort`, `frozenColumns`); the grid never imports the schema (the walls of
 * the Estimator chunk), so a test checks the two stay assignable.
 *
 * The host passes its field registry: every field a view may name, with how it shows, edits,
 * groups and sorts. Pure: no React.
 */
import type { GridColumn, GridField, Quantity } from './fields'
import type { GroupLevel, RowModelOptions } from './row-model'

export const CRITERION_OPERATORS = [
  '=',
  '!=',
  '<',
  '<=',
  '>',
  '>=',
  'in',
  'between',
  'contains',
] as const

export type GridCriterion =
  | { field: string; op: (typeof CRITERION_OPERATORS)[number]; value: unknown }
  | { axisId: string; codes?: readonly string[]; from?: string; to?: string }

export interface GridView {
  columns: readonly { field: string; width?: number }[]
  groups: readonly { field: string; withTotals: boolean; separator?: boolean }[]
  where?: { categories?: readonly string[]; criteria?: readonly GridCriterion[] }
  /** Line order within each group, first level first (session state; not in the schema's view). */
  sort?: readonly { field: string; descending?: boolean }[]
  /** The first N columns stay put when the grid scrolls sideways. */
  frozenColumns?: number
}

type Values = Readonly<Record<string, unknown>>

/** One field a view may name. */
export interface GridFieldDef {
  id: string
  header: string
  width: number
  field: GridField
  editable: boolean
  /** The group key of a line (default: the field's text); and the header text of a key. */
  groupKey?(values: Values): string
  groupLabel?(key: string): string
  /** The order of its groups (see `GroupLevel.order`); by key when absent. */
  groupOrder?: GroupLevel['order']
  /** Line order by this field (see `compareValues`, the default). */
  compare?(a: unknown, b: unknown): number
}

/** What the host knows about lines beyond their field values. */
export interface GridViewHost {
  fields: ReadonlyMap<string, GridFieldDef>
  /** The locale text sorts in (the host's); the runtime's when absent. */
  locale?: string
  /** The categories a line belongs to (for `where.categories`). */
  categories?(values: Values): readonly string[]
  /** A line's code on a classification axis (for axis criteria). */
  axisCode?(values: Values, axisId: string): string | undefined
}

export interface ResolvedView {
  columns: GridColumn[]
  groupBy: GroupLevel[]
  filter?: RowModelOptions<object>['filter']
  compare?: RowModelOptions<object>['compare']
  frozenColumns: number
  /** Field ids the view names that the registry does not have (left out). */
  unknownFields: string[]
}

const collators = new Map<string, Intl.Collator>()
/** A natural-order collator (`2` before `10`, case ignored) of a locale. */
function collatorOf(locale = ''): Intl.Collator {
  let collator = collators.get(locale)
  if (!collator)
    collators.set(
      locale,
      (collator = new Intl.Collator(locale || undefined, { numeric: true, sensitivity: 'base' })),
    )
  return collator
}

/** A value as criteria and sorting read it: a quantity's amount, else itself. */
function plain(value: unknown): unknown {
  if (value && typeof value === 'object' && 'amount' in value) return (value as Quantity).amount
  return value
}

const isBlank = (v: unknown) => v === null || v === undefined || v === ''

/** Orders two values: numbers by size, text naturally (`2` before `10`), blanks last. */
export function compareValues(a: unknown, b: unknown, locale?: string): number {
  const x = plain(a)
  const y = plain(b)
  if (isBlank(x) || isBlank(y)) return isBlank(x) ? (isBlank(y) ? 0 : 1) : -1
  if (typeof x === 'number' && typeof y === 'number') return x - y
  return collatorOf(locale).compare(String(x), String(y))
}

/**
 * The sort after Enter on a focused column header: a plain press sorts by that column alone
 * (again: reversed); with Shift it adds the column as the next level (again: reversed; a third
 * time: removed), as spreadsheets do. A click where a click sorts takes `cycleSort`.
 */
export function nextSort(
  sort: GridView['sort'],
  field: string,
  addLevel: boolean,
): NonNullable<GridView['sort']> {
  const current = sort ?? []
  const at = current.findIndex((s) => s.field === field)
  if (!addLevel) {
    const only = at === 0 && current.length === 1
    return [{ field, descending: only ? !current[0].descending : false }]
  }
  if (at === -1) return [...current, { field, descending: false }]
  if (!current[at].descending)
    return current.map((s, i) => (i === at ? { field, descending: true } : s))
  return current.filter((_, i) => i !== at)
}

/**
 * The sort after a header click where a click sorts (`DataGridProps.sortOnHeaderClick`, TE5 and
 * `TE-0` of one-table-engine.md): a plain click cycles the column ascending, descending and off
 * (the order the schedule view, the Markups List and the Summary cycle through); a click on a
 * column other than the only sort starts it ascending alone. With Shift it adds a level as
 * `nextSort` does (added, reversed, removed).
 */
export function cycleSort(
  sort: GridView['sort'],
  field: string,
  addLevel: boolean,
): NonNullable<GridView['sort']> {
  if (addLevel) return nextSort(sort, field, true)
  const only = sort?.length === 1 && sort[0].field === field ? sort[0] : null
  if (!only) return [{ field, descending: false }]
  return only.descending ? [] : [{ field, descending: true }]
}

/** Whether a line's value meets a field criterion. */
export function meetsCriterion(
  value: unknown,
  op: (typeof CRITERION_OPERATORS)[number],
  target: unknown,
): boolean {
  const v = plain(value)
  switch (op) {
    case '=':
      return compareEqual(v, target)
    case '!=':
      return !compareEqual(v, target)
    case '<':
      return !isBlank(v) && compareValues(v, target) < 0
    case '<=':
      return !isBlank(v) && compareValues(v, target) <= 0
    case '>':
      return !isBlank(v) && compareValues(v, target) > 0
    case '>=':
      return !isBlank(v) && compareValues(v, target) >= 0
    case 'in':
      return Array.isArray(target) && target.some((t) => compareEqual(v, t))
    case 'between':
      return (
        Array.isArray(target) &&
        target.length === 2 &&
        !isBlank(v) &&
        compareValues(v, target[0]) >= 0 &&
        compareValues(v, target[1]) <= 0
      )
    case 'contains':
      return (
        !isBlank(v) &&
        String(v)
          .toLowerCase()
          .includes(String(target ?? '').toLowerCase())
      )
  }
}

function compareEqual(v: unknown, target: unknown): boolean {
  if (isBlank(v) || isBlank(target)) return isBlank(v) && isBlank(target)
  return compareValues(v, target) === 0
}

function axisMeets(code: string | undefined, c: Extract<GridCriterion, { axisId: string }>) {
  if (code === undefined) return false
  if (c.codes && !c.codes.includes(code)) return false
  if (c.from !== undefined && collatorOf().compare(code, c.from) < 0) return false
  if (c.to !== undefined && collatorOf().compare(code, c.to) > 0) return false
  return true
}

/** The view's columns, groups, filter and order, from the host's field registry. */
export function resolveView(view: GridView, host: GridViewHost): ResolvedView {
  const unknownFields: string[] = []
  const def = (id: string) => {
    const found = host.fields.get(id)
    if (!found && !unknownFields.includes(id)) unknownFields.push(id)
    return found
  }
  const columns: GridColumn[] = []
  for (const c of view.columns) {
    const field = def(c.field)
    if (field)
      columns.push({
        id: field.id,
        header: field.header,
        width: c.width ?? field.width,
        field: field.field,
        editable: field.editable,
      })
  }
  const groupBy: GroupLevel[] = []
  for (const g of view.groups) {
    const field = def(g.field)
    if (!field) continue
    groupBy.push({
      key: field.groupKey ?? ((values) => field.field.format(values[field.id])),
      label: field.groupLabel ?? ((key) => key || `No ${field.header.toLowerCase()}`),
      totals: g.withTotals,
      order: field.groupOrder,
    })
  }
  const criteria = view.where?.criteria ?? []
  const categories = view.where?.categories
  const tests: Array<(values: Values) => boolean> = []
  if (categories?.length) {
    const wanted = new Set(categories)
    tests.push((values) => (host.categories?.(values) ?? []).some((c) => wanted.has(c)))
  }
  for (const c of criteria) {
    if ('axisId' in c) tests.push((values) => axisMeets(host.axisCode?.(values, c.axisId), c))
    else if (def(c.field)) tests.push((values) => meetsCriterion(values[c.field], c.op, c.value))
  }
  const sort = (view.sort ?? []).filter((s) => def(s.field))
  return {
    columns,
    groupBy,
    filter: tests.length ? (values) => tests.every((t) => t(values)) : undefined,
    compare: sort.length
      ? (a, b) => {
          for (const s of sort) {
            const x = a[s.field]
            const y = b[s.field]
            const order =
              host.fields.get(s.field)?.compare?.(x, y) ?? compareValues(x, y, host.locale)
            // Blanks stay last either way.
            if (order !== 0)
              return s.descending && !isBlank(plain(x)) && !isBlank(plain(y)) ? -order : order
          }
          return 0
        }
      : undefined,
    frozenColumns: Math.max(0, Math.min(view.frozenColumns ?? 0, columns.length)),
    unknownFields,
  }
}
