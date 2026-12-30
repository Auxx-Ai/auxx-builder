/**
 * The takeoff's export as an Excel workbook: one sheet per `ExportSheet`, numbers as numbers so
 * Excel sums them, formula text as text so nothing runs. The title block stands on the first sheet;
 * every sheet's header row is frozen under its notes.
 */
import { writeXlsxBook, xlsxSheetNames, type XlsxCell, type XlsxSheet } from '../ui/grid/xlsx-book'
import type { ExportSheet, TakeoffExportBook } from './export-model'

/** A column's width in characters: its longest cell, within reason. */
const widthsOf = (sheet: ExportSheet) =>
  sheet.headers.map((header, at) => {
    const longest = sheet.rows.reduce(
      (most, row) => Math.max(most, row.cells[at]?.text.length ?? 0),
      header.length,
    )
    return Math.min(60, Math.max(8, longest + 2))
  })

/** The rows above a sheet's table and the table, with where the table starts. */
function sheetRows(sheet: ExportSheet, lead: readonly string[]) {
  const top: XlsxCell[][] = [...lead, ...sheet.notes].map((line) => [line])
  if (top.length) top.push([])
  const headerAt = top.length
  const rows: XlsxCell[][] = [
    ...top,
    [...sheet.headers],
    ...sheet.rows.map((row) => row.cells.map((cell) => cell.value)),
  ]
  const bold = [
    ...(lead.length ? [0] : []),
    headerAt,
    ...sheet.rows.flatMap((row, at) => (row.kind === 'line' ? [] : [headerAt + 1 + at])),
  ]
  return { rows, headerAt, bold }
}

/** Where a sheet's header row lands; a reader of the file starts its table there. */
export const exportHeaderRow = (book: TakeoffExportBook, sheetAt: number): number =>
  sheetRows(book.sheets[sheetAt], sheetAt === 0 ? [book.title, ...book.lines] : []).headerAt

/** `book` as `.xlsx` bytes. */
export function takeoffExportXlsx(book: TakeoffExportBook): Uint8Array {
  const names = xlsxSheetNames(book.sheets.map((sheet) => sheet.name))
  const sheets = book.sheets.map((sheet, at): XlsxSheet => {
    const { rows, headerAt, bold } = sheetRows(sheet, at === 0 ? [book.title, ...book.lines] : [])
    return {
      name: names[at],
      rows,
      widths: widthsOf(sheet),
      frozenRows: headerAt + 1,
      frozenColumns: sheet.frozen,
      boldRows: bold,
    }
  })
  return writeXlsxBook(sheets)
}
