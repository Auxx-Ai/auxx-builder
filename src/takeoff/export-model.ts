/**
 * The takeoff's export as one model: pure, from the workbook as read to sheets of cells, which the
 * Excel and PDF writers lay out and add nothing to.
 *
 * - **A tab's sheet is its grid.** Rows, columns and order are `workbookGrid`'s, and a cell is what
 *   the grid's field holds: its number for Excel, and its own text for the PDF, so an export cannot
 *   disagree with what the workbook shows.
 * - **Lists** gives each condition's Measures, Inputs and Formulas (WB47, WB48), each under the
 *   status its rows read (WB74). A condition's Formulas stand with no assembly: those rows read Not
 *   priced and their quantities are carried all the same (WB50).
 * - **Work items**: with the preference on, a tab's work item columns export as the grid shows
 *   them, and the sheet's note names them under their band, "Work items", each with its unit and
 *   Priced by. The Lists give each condition's work items with a quantity, Priced by in the Formula
 *   column's place.
 * - **The cover** is the sign-off, sheet by sheet, the changes since the last issue, and the money
 *   by element for a chosen bid, which is `pricedByElement`'s, as on the Summary.
 *
 * Nothing concrete here (WB4). The estimate's By phase code view is the estimate's: it is not part
 * of this export.
 */
import { PDF_ONLY } from '../config/app-edition'
import type { ProjectTakeoffSignOff, TakeoffSignature } from '../project-records/takeoff-sign-off'
import { lastTakeoffIssue } from '../project-records/takeoff-sign-off'
import type { EstimateWorkItems } from '../shell/estimate-link'
import { DEFAULT_FORMAT, type GridColumn, moneyField, numberField } from '../ui/grid/fields'
import type { GridRow } from '../ui/grid/types'
import type { TakeoffBidRef, TakeoffRow } from './contract/row'
import { WORK_ITEMS_BAND, type WorkbookColumn } from './element-grid'
import { conditionStatusWord, openConditionCount } from './contract/row-status'
import type { TakeoffChanges } from './sign-off-changes'
import { pricedByElement } from './summary-model'
import type { WorkbookRead, WorkbookSheetRead } from './workbook-read'

/** A cell: the value Excel holds, and the text the PDF prints. */
export interface ExportCell {
  value: string | number | null
  text: string
}

export type ExportRowKind = 'line' | 'group' | 'total'

export interface ExportRow {
  kind: ExportRowKind
  /** One per header. */
  cells: readonly ExportCell[]
}

export interface ExportSheet {
  /** A tab's label, or Sign-off, Summary… */
  name: string
  /** What the sheet says before its table. */
  notes: readonly string[]
  headers: readonly string[]
  /** Columns repeated when the PDF runs on across pages. */
  frozen: number
  rows: readonly ExportRow[]
  /** The tab it is, for a test or a reader; absent on the cover sheets. */
  elementId?: string
}

export interface TakeoffExportBook {
  title: string
  /** The lines under the title on every format. */
  lines: readonly string[]
  sheets: readonly ExportSheet[]
}

export interface TakeoffExportInput {
  project: { name: string; number?: string }
  read: WorkbookRead
  signOff: ProjectTakeoffSignOff | undefined
  /** The bid exported with, as the toolbar picks it; null: the takeoff alone. */
  bid: TakeoffBidRef | null
  /** Its work items, for the money by element. */
  items: EstimateWorkItems | null
  /** What changed since the last issue; null with none. */
  changes: TakeoffChanges | null
  /** ISO 8601. */
  at: string
}

const text = (value: string | null | undefined): ExportCell => ({
  value: value || null,
  text: value ?? '',
})

const QUANTITY = numberField(2, DEFAULT_FORMAT, 'none')

const number = (value: number | null | undefined): ExportCell =>
  typeof value === 'number' ? { value, text: QUANTITY.format(value) } : { value: null, text: '' }

/** A cell of `column` holding `value`: a number stays one; anything else is its field's text. */
function gridCell(column: GridColumn, value: unknown): ExportCell {
  if (value === undefined) return { value: null, text: '' }
  const shown = column.field.format(value)
  return { value: typeof value === 'number' ? value : shown || null, text: shown }
}

/**
 * The note over a tab's sheet naming its work item columns (WE7): "Work items: Concrete (CY), priced
 * by Table by Mix; Rebar (LB), priced by 03-2100." None: no note.
 */
export function workItemsNote(read: Pick<WorkbookSheetRead, 'grid'>): string | null {
  const shown = new Set(read.grid.columns.map((column) => column.id))
  const items = [...read.grid.specs.values()].filter(
    (spec): spec is Spec<'workItem'> => spec.of === 'workItem' && shown.has(spec.id),
  )
  if (!items.length) return null
  const each = items.map(
    (spec) =>
      `${spec.field.name}${spec.unit ? ` (${spec.unit})` : ''}, ${
        spec.pricedByWords === 'No item' ? 'no item yet' : `priced by ${spec.pricedByWords}`
      }`,
  )
  return `${WORK_ITEMS_BAND}: ${each.join('; ')}.`
}

/** A tab as a sheet: every row of its grid, in its order, with the shown columns. */
export function tabSheet(read: Pick<WorkbookSheetRead, 'element' | 'grid'>): ExportSheet {
  const { grid, element } = read
  const { columns } = grid
  const note = workItemsNote(read)
  const labelled = (kind: ExportRowKind, label: string, values: Record<string, unknown>) => ({
    kind,
    cells: columns.map((column, at) =>
      at === 0 ? text(label) : gridCell(column, values[column.id]),
    ),
  })
  const rows = grid.rows.flatMap((row): ExportRow[] => {
    switch (row.kind) {
      case 'line':
        return [{ kind: 'line', cells: columns.map((c) => gridCell(c, row.values[c.id] ?? null)) }]
      case 'group-header':
        return [labelled('group', row.label ?? '', {})]
      case 'group-footer':
        return [labelled('total', row.label ?? 'Total', row.values as Record<string, unknown>)]
      case 'grand-total':
        return [labelled('total', row.label ?? 'Total', row.values as Record<string, unknown>)]
      default:
        return []
    }
  })
  return {
    name: element.label,
    notes: note ? [note] : [],
    headers: columns.map((column) => column.header),
    frozen: grid.frozen,
    rows,
    elementId: element.id,
  }
}

const LIST_HEADERS = [
  'Element',
  'Condition',
  'Status',
  'List',
  'Name',
  'Unit',
  'Formula',
  'Value',
] as const

type Spec<K extends WorkbookColumn['of']> = Extract<WorkbookColumn, { of: K }>

const allColumns = ({ grid }: Pick<WorkbookSheetRead, 'grid'>) =>
  new Map([...grid.columns, ...grid.extraColumns].map((column) => [column.id, column]))

const shownOf = (
  lines: ReadonlyMap<string, GridRow>,
  rows: readonly TakeoffRow[],
  columnId: string,
) =>
  rows.flatMap((row) => {
    const value = lines.get(row.id)?.values[columnId]
    return value === null || value === undefined ? [] : [value]
  })

/** What a list's column reads across `rows`: its total where the grid adds it, else its value. */
function listValue(
  lines: ReadonlyMap<string, GridRow>,
  rows: readonly TakeoffRow[],
  column: GridColumn,
) {
  const values = shownOf(lines, rows, column.id)
  if (!values.length) return null
  if (column.field.aggregate === 'sum' && values.every((value) => typeof value === 'number'))
    return gridCell(
      column,
      (values as number[]).reduce((sum, value) => sum + value, 0),
    )
  const distinct = [...new Set(values)]
  return distinct.length === 1 ? gridCell(column, distinct[0]) : text(`${distinct.length} values`)
}

const sameKey = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase()

/** One sheet's rows of the Lists. */
function listRows(read: WorkbookSheetRead): ExportRow[] {
  const columns = allColumns(read)
  const specs = [...read.grid.specs.values()]
  const lines = new Map(read.grid.rows.map((row) => [row.id, row]))
  return read.setup.conditions.flatMap((condition) => {
    const rows = read.rows.filter(
      (row) => row.condition.id === condition.id && row.source.scope.id === condition.scope.id,
    )
    if (!rows.length) return []
    const status = conditionStatusWord(rows.map(read.grid.status)) ?? ''
    const line = (
      list: string,
      name: string,
      unit: string | undefined,
      formula: string,
      value: ExportCell | null,
    ): ExportRow => ({
      kind: 'line',
      cells: [
        text(read.element.label),
        text(condition.name),
        text(status),
        text(list),
        text(name),
        text(unit),
        text(formula),
        value ?? { value: null, text: '' },
      ],
    })
    const own = condition.formulas ?? []
    const out: ExportRow[] = []
    const measures = specs.filter(
      (spec): spec is Spec<'measure'> =>
        spec.of === 'measure' && !own.some((formula) => sameKey(formula.name, spec.measure)),
    )
    for (const spec of measures) {
      const value = listValue(lines, rows, columns.get(spec.id)!)
      if (value) out.push(line('Measure', spec.measure, spec.unit, '', value))
    }
    for (const spec of specs) {
      if (spec.of !== 'input') continue
      const value = listValue(lines, rows, columns.get(spec.id)!)
      if (value) out.push(line('Input', spec.input.name, spec.unit, '', value))
    }
    // takeoff-fields.md F20: a field's values, as the tab's column reads them.
    for (const spec of specs) {
      if (spec.of !== 'field') continue
      const column = columns.get(spec.id)
      const value = column ? listValue(lines, rows, column) : null
      if (value) out.push(line('Field', spec.field.name, spec.unit, '', value))
    }
    // WE7: a work item's quantity, with what prices it where a formula would stand.
    for (const spec of specs) {
      if (spec.of !== 'workItem') continue
      const column = columns.get(spec.id)
      const value = column ? listValue(lines, rows, column) : null
      if (value && value.value !== 0)
        out.push(line('Work item', spec.field.name, spec.unit, spec.pricedByWords, value))
    }
    for (const formula of own) {
      // Its value is the row's measure of its name, shown as the field of that name where one is
      // (F20: the tab shows one column of a name, the field's).
      const spec =
        specs.find(
          (entry): entry is Spec<'field'> =>
            entry.of === 'field' && sameKey(entry.field.name, formula.name),
        ) ??
        specs.find(
          (entry): entry is Spec<'measure'> =>
            entry.of === 'measure' && sameKey(entry.measure, formula.name),
        )
      const value = spec ? listValue(lines, rows, columns.get(spec.id)!) : null
      out.push(line('Formula', formula.name, spec?.unit, formula.formula, value))
    }
    for (const spec of specs) {
      if (spec.of !== 'formula') continue
      const value = listValue(lines, rows, columns.get(spec.id)!)
      if (!value) continue
      const bidLines = rows.flatMap((row) => read.bid?.rows.get(row.id)?.lineId ?? [])
      const formula = bidLines.flatMap((id) => spec.text[id] ?? [])[0] ?? ''
      const name = spec.header.replace(/ \([^)]*\)$/, '')
      out.push(line('Formula, assembly', name, spec.unit, formula, value))
    }
    return out
  })
}

const dateOf = (iso: string) => iso.slice(0, 10)

const signed = (signature: TakeoffSignature | undefined) =>
  signature
    ? `${signature.name}, ${dateOf(signature.at)}${signature.viaAgent ? ' (by the agent)' : ''}`
    : ''

/** The sign-off, element by element, with the bid's money beside it. */
function signOffSheet(input: TakeoffExportInput): ExportSheet {
  const { read, signOff, bid, items } = input
  const money = moneyField({
    ...DEFAULT_FORMAT,
    currency: bid?.currency ?? DEFAULT_FORMAT.currency,
  })
  const priced = items ? pricedByElement(items, read.summary.elements) : null
  const moneyCell = (value: number): ExportCell => ({ value, text: money.format(value) })
  const headers = [
    'Element',
    'Trade',
    'Rows',
    'Open',
    'Takeoff by',
    'Reviewed by',
    'Plans dated',
    ...(priced ? [`Priced, ${bid?.name ?? 'bid'}`] : []),
  ]
  const rows: ExportRow[] = read.summary.elements
    .filter((element) => element.rowCount > 0 || priced?.byElement.has(element.id))
    .map((element) => {
      const sheet = signOff?.sheets?.find((entry) => entry.elementId === element.id)
      return {
        kind: 'line' as const,
        cells: [
          text(element.label),
          text(element.template?.trade),
          number(element.rowCount),
          number(openConditionCount(element, items)),
          text(signed(sheet?.takeoffBy)),
          text(signed(sheet?.reviewedBy)),
          text(sheet?.plansDated),
          ...(priced ? [moneyCell(priced.byElement.get(element.id) ?? 0)] : []),
        ],
      }
    })
  const blanks = (count: number) => Array.from({ length: count }, () => text(''))
  if (priced?.outside)
    rows.push({
      kind: 'line',
      cells: [text('Not in the takeoff'), ...blanks(6), moneyCell(priced.outside)],
    })
  if (priced)
    rows.push({
      kind: 'total',
      cells: [text('Total priced'), ...blanks(6), moneyCell(priced.total)],
    })
  return { name: 'Sign-off', notes: [], headers, frozen: 1, rows }
}

/** What changed since the last issue, row by row; absent with no issue. */
export function changesSheet(changes: TakeoffChanges): ExportSheet {
  const rows: ExportRow[] = changes.sheets.flatMap((sheet) => {
    const row = (change: string, name: string, before: number | null, after: number | null) => ({
      kind: 'line' as const,
      cells: [text(sheet.label), text(change), text(name), number(before), number(after)],
    })
    return [
      ...sheet.totals.map((total) => row('Total', total.header, total.before, total.after)),
      ...sheet.added.map((entry) => row('Row added', entry.label, null, null)),
      ...sheet.removed.map((entry) => row('Row removed', entry.label, null, null)),
      ...sheet.changed.map((entry) => row('Row changed', entry.label, null, null)),
    ]
  })
  return {
    name: `Since issue ${changes.issue.number}`,
    notes: [
      changes.sheets.length
        ? `Changes since issue ${changes.issue.number}, made ${dateOf(changes.issue.at)} by ${changes.issue.by}.`
        : `Nothing changed since issue ${changes.issue.number}, made ${dateOf(changes.issue.at)} by ${changes.issue.by}.`,
    ],
    headers: ['Element', 'Change', 'What', 'At the issue', 'Now'],
    frozen: 1,
    rows,
  }
}

/** The export of `input`. */
export function takeoffExportBook(input: TakeoffExportInput): TakeoffExportBook {
  const { project, read, signOff, bid, changes, at } = input
  const issue = lastTakeoffIssue(signOff)
  const unjoined = read.sheets.reduce((sum, sheet) => sum + (sheet.bid?.unjoined ?? 0), 0)
  const lines = [
    ...(project.number ? [`Project ${project.number}`] : []),
    `Exported ${dateOf(at)}`,
    issue
      ? `Issue ${issue.number}, ${dateOf(issue.at)} by ${issue.by}${issue.note ? `: ${issue.note}` : ''}`
      : 'Not issued yet',
    ...(bid
      ? [`Bid: ${bid.name} (${bid.state === 'frozen' ? 'Frozen' : 'Live'})`]
      : PDF_ONLY
        ? []
        : ['No bid: the takeoff alone']),
    ...(read.coverage.complete
      ? []
      : [`Part of the takeoff only: ${read.coverage.message ?? 'some sheets were not read'}`]),
    ...(unjoined
      ? [
          `${unjoined} of this bid’s passes split differently from these rows, so their bid columns stay empty.`,
        ]
      : []),
  ]
  const lists = read.sheets.flatMap(listRows)
  return {
    title: `${project.name}: takeoff`,
    lines,
    sheets: [
      signOffSheet(input),
      ...(changes ? [changesSheet(changes)] : []),
      ...read.sheets.map(tabSheet),
      {
        name: 'Measures, Inputs, Formulas',
        notes: [
          'Each condition’s three lists. A value is the condition’s total where its column adds up.',
        ],
        headers: LIST_HEADERS,
        frozen: 2,
        rows: lists,
      },
    ],
  }
}

export const exportFileBase = (name: string) =>
  `${name.replace(/[\\/:*?"<>|]/g, ' ').trim() || 'Project'} - Takeoff`
