/**
 * What an Export as PDF from a project left out or moved (`project-export.ts`'s counts), as the
 * lines its result shows: the toast of Home's export (`exportResultText`) and the Export dialog on
 * the Sheets tab (`SheetStore.exportPdf`, docs/tasks/project-sheets-limits `SG-17`). Pure, without
 * pdf-lib.
 */
import type { ProjectExportResult } from './project-export'

const plural = (count: number, one: string, many = `${one}s`) =>
  `${count} ${count === 1 ? one : many}`

/** The result's notes and whether any is a warning (a markup or sheet left out). */
export function projectExportNotes(
  result: Pick<ProjectExportResult, 'skipped' | 'unreadable' | 'mappedRecords' | 'droppedRecords'>,
): { lines: string[]; warn: boolean } {
  const lines: string[] = []
  if (result.mappedRecords)
    lines.push(
      `${plural(result.mappedRecords, 'markup')} on earlier revisions moved onto the current one.`,
    )
  if (result.droppedRecords)
    lines.push(
      `${plural(result.droppedRecords, 'markup')} on earlier revisions left out (not aligned).`,
    )
  if (result.skipped.length)
    lines.push(
      `Left out: ${result.skipped.map((skip) => `${skip.number} (${skip.reason})`).join('; ')}.`,
    )
  if (result.unreadable.length)
    lines.push(`${plural(result.unreadable.length, 'sheet')} could not be read.`)
  const warn = !!(result.droppedRecords || result.skipped.length || result.unreadable.length)
  return { lines, warn }
}
