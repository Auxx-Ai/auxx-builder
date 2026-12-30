/**
 * CSV of the Markups List (PDF-3 plan): the shown columns, groups, subtotals and totals as the list
 * shows them, values in their own format, then a second column set of plain numbers for each shown
 * quantity column but Count (`Length (ft)`), in the units of the whole list's total format. Custom
 * columns are written as their cells show them. File `<name> markups.csv`. Cells are written as the
 * grid shows them (`markupsListCellText`: each column's field over the row's values), the first
 * column indented by the row's depth. Per point: the same writer over the table built with
 * `perPoint`, one row per count point (a column schedule) or per value set of a Linear (the Mark
 * column naming its segments), file `<name> points.csv`.
 *
 * The field quoting, formula guard, indent, line ends, plain numbers and byte order mark are the
 * grid's CSV writer's (`src/ui/grid/csv.ts`), the rules the builder's schedule CSV shares.
 */
import {
  CSV_BOM,
  CSV_INDENT,
  CSV_LINE_END,
  csvField,
  csvText,
  plainNumber,
} from '../../ui/grid/csv'
import { measureQuantityInUnit } from '../measure/format'
import { customColumnIdOf } from '../model/markups-list'
import {
  COLUMN_QUANTITY,
  isQuantityColumn,
  type MarkupsListColumnInfo,
  type MarkupsListQuantityColumn,
} from './columns'
import { markupsListCellText, type MarkupsListTable, quantityUnitLabel } from './table'

/**
 * Columns whose text is a plain number, written as is (a negative number keeps its sign): Count and
 * the custom number and formula columns.
 */
const isPlainNumber = (column: MarkupsListColumnInfo): boolean =>
  column.id === 'count' ||
  column.id === 'count-waste' ||
  (column.numeric && customColumnIdOf(column.id) !== null)

export const csvLine = (fields: readonly string[]): string => fields.map(csvField).join(',')

/** The Markups List table as CSV text (no byte order mark; `downloadMarkupsListCsv` adds it). */
export function markupsListCsv(table: MarkupsListTable): string {
  const { columns, rows, format } = table
  const plain: MarkupsListQuantityColumn[] = format
    ? columns.flatMap((column) =>
        isQuantityColumn(column.id) && COLUMN_QUANTITY[column.id] !== 'count' ? [column.id] : [],
      )
    : []
  const header = [
    ...columns.map((column) => csvText(column.heading, false)),
    ...plain.map((id) => {
      const heading = columns.find((column) => column.id === id)!.heading
      return csvText(`${heading} (${quantityUnitLabel(id, format!)})`, false)
    }),
  ]
  const lines = [
    csvLine(header),
    ...rows.map((row) =>
      csvLine([
        ...columns.map((column, index) => {
          const text = markupsListCellText(table, row, index)
          return text
            ? (index === 0 ? CSV_INDENT.repeat(row.depth) : '') +
                csvText(text, isPlainNumber(column))
            : ''
        }),
        ...plain.map((id) => {
          const value = row.numbers[id]
          return value === undefined
            ? ''
            : plainNumber(measureQuantityInUnit(value, COLUMN_QUANTITY[id], format!))
        }),
      ]),
    ),
  ]
  return lines.map((line) => line + CSV_LINE_END).join('')
}

/**
 * `<name> markups.csv` (`<name> points.csv` for the per-point CSV), without the characters a file
 * name cannot hold.
 */
export const markupsListCsvFileName = (
  documentName: string,
  rows: 'markups' | 'points' = 'markups',
): string => `${documentName.replace(/[\\/:*?"<>|]/g, '-').trim() || 'PDF'} ${rows}.csv`

/** CSV text as the file Export CSV saves: UTF-8 with a byte order mark (saved through `platform.files`). */
export const markupsListCsvFile = (csv: string): Blob =>
  new Blob([CSV_BOM + csv], { type: MARKUPS_LIST_CSV_MIME })

export const MARKUPS_LIST_CSV_MIME = 'text/csv;charset=utf-8'
