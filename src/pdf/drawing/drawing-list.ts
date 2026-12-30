/**
 * A drawing list read against the sheets found (the plan's "meta" role: a drawing list checks the
 * index). Pure: a drawing list schedule's reading and the sheets of the set in, issues out;
 * `../drawing-index/elements.ts` lists them as checks.
 *
 * - **Rows:** each row whose key cell is a sheet number, with its title (the NAME, TITLE or
 *   DESCRIPTION column) and whether the current issue lists it: issue columns hold marks only ("X",
 *   "●"); a row is issued when the last of them is marked (or there are none).
 * - **Issues:** a sheet listed and issued that no document of the set has; a sheet of the set,
 *   of a series the list covers (its sheet numbers' letters, "S"), that the list leaves out; a
 *   sheet whose title block and list titles differ (case, spaces and punctuation aside, and one
 *   holding the other, a title read short, is no difference).
 */
import { foldSheetNumber } from './title-block'

/** The parts of a schedule reading a drawing list is read from (`ScheduleReading`). */
export interface DrawingListReading {
  headers: readonly string[]
  keyIndex: number
  rows: readonly { index: number; mark: string; values: Readonly<Record<string, string>> }[]
}

export interface DrawingListRow {
  /** The row's index in the table's rows. */
  index: number
  number: string
  title: string | null
  /** Listed in the current issue (its last issue column marked, or no issue columns). */
  issued: boolean
}

/** A sheet of the set, as the sheet index read it. */
export interface SetSheet {
  documentId: string
  pageId: string
  number: string
  title: string | null
}

export type DrawingListIssue =
  | { kind: 'missing'; row: DrawingListRow }
  | { kind: 'unlisted'; sheet: SetSheet }
  | { kind: 'title'; sheet: SetSheet; row: DrawingListRow }

/** A title folded for comparing: letters and digits only. */
const foldTitleCompact = (title: string): string => title.toUpperCase().replace(/[^A-Z0-9]/g, '')

/** A sheet number: letters, then a digit. */
const SHEET_NUMBER = /^[A-Z]{1,4}[-.\s]?\d[\w.-]*$/i
const TITLE_HEADER = /\b(NAME|TITLE|DESCRIPTION)\b/i
const ISSUE_MARK = /^[X✓✔•●√*]$/i

/** The series of a sheet number: its leading letters ("S" of S2.01, "FP" of FP-101). */
const seriesOf = (number: string) => /^[A-Z]+/.exec(foldSheetNumber(number))?.[0] ?? ''

/** The rows of a drawing list (see the file comment). */
export function drawingListRows(reading: DrawingListReading): DrawingListRow[] {
  const { headers, keyIndex } = reading
  if (keyIndex < 0) return []
  const titleHeader = headers.find((header, i) => i !== keyIndex && TITLE_HEADER.test(header))
  const issueHeaders = headers.filter((header, i) => {
    if (i === keyIndex || header === titleHeader) return false
    const cells = reading.rows.map((row) => row.values[header]?.trim()).filter(Boolean)
    const marks = cells.filter((cell) => ISSUE_MARK.test(cell as string)).length
    return marks > 0 && marks >= 0.8 * cells.length
  })
  const current = issueHeaders[issueHeaders.length - 1]
  return reading.rows
    .filter((row) => SHEET_NUMBER.test(row.mark.trim()))
    .map((row) => ({
      index: row.index,
      number: row.mark.trim(),
      title: (titleHeader && row.values[titleHeader]?.trim()) || null,
      issued: !current || !!row.values[current]?.trim(),
    }))
}

/** The issues of a drawing list's rows against the set's sheets (see the file comment). */
export function drawingListIssues(
  rows: readonly DrawingListRow[],
  sheets: readonly SetSheet[],
): DrawingListIssue[] {
  const issues: DrawingListIssue[] = []
  const listed = new Map(rows.map((row) => [foldSheetNumber(row.number), row]))
  const found = new Map<string, SetSheet>()
  for (const sheet of sheets) {
    const key = foldSheetNumber(sheet.number)
    if (!found.has(key)) found.set(key, sheet)
  }
  for (const row of rows)
    if (row.issued && !found.has(foldSheetNumber(row.number))) issues.push({ kind: 'missing', row })
  const series = new Set(rows.map((row) => seriesOf(row.number)).filter(Boolean))
  for (const sheet of found.values()) {
    const row = listed.get(foldSheetNumber(sheet.number))
    if (!row) {
      if (series.has(seriesOf(sheet.number))) issues.push({ kind: 'unlisted', sheet })
      continue
    }
    if (!row.title || !sheet.title) continue
    const a = foldTitleCompact(row.title)
    const b = foldTitleCompact(sheet.title)
    if (a && b && !a.includes(b) && !b.includes(a)) issues.push({ kind: 'title', sheet, row })
  }
  return issues
}
