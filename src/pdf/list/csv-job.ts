/**
 * Export CSV over every sheet as a background job: the listed rows (`query.markups(list.filter)`)
 * walked `PROJECT_LIST_CHUNK` ids at a time, each chunk's entries asked with `query.listEntries({
 * ids })` and, in project mode, the full records of the rows whose CSV cells read geometry
 * (`query.records(chunkIds)`: a count's points in the per-point CSV, the parts an object's values
 * come from for a field column), yielding to the event loop between chunks, cancellable, with
 * progress. Then the same table and the same writer as a single PDF (`markupsListEntriesTable`,
 * `markupsListCsv`), so the text is the one the synchronous export writes. Building the table and
 * the text at the end is one synchronous pass over the entries.
 *
 * A single PDF keeps today's synchronous export (`markupsListCsv(markupsListTable(…))`); the job
 * works on a file query too (the tests compare the two).
 */
import type { PdfDocument } from '../model/document'
import type { PdfMarkupsListSetup } from '../model/markups-list'
import { fieldColumnIdOf, fieldSourceColumnIdOf } from './columns'
import type { MarkupRow, SheetQuery } from '../store/types'
import { markupsListCsv } from './csv'
import type { MarkupsListEntry } from './entries'
import { markupsListEntriesTable } from './table'
import { chunkedListJob, isProjectListQuery, type ListJob, type ListJobOptions } from './window'

export interface MarkupsListCsvJobOptions extends ListJobOptions {
  /** One row per count point (the per-point CSV). */
  perPoint?: boolean
}

/** Whether a row's CSV cells read its geometry (the full record), beyond its entry. */
const rowNeedsRecord = (row: MarkupRow, perPoint: boolean, zoneColumns: boolean): boolean =>
  zoneColumns ||
  // A Linear's value sets read its points.
  (perPoint && (row.kind === 'measure-count' || row.kind === 'measure-polylength'))

/**
 * The CSV text of the Markups List of every markup `query` answers for, with the list setup
 * `list` (default: `setup`'s), as a job (see the file comment).
 */
export function markupsListCsvJob(
  query: SheetQuery,
  setup: PdfDocument,
  list: PdfMarkupsListSetup = setup.records.markupsList,
  options: MarkupsListCsvJobOptions = {},
): ListJob<string> {
  const perPoint = options.perPoint ?? false
  const rows = query.markups(list.filter)
  const byId = new Map(rows.map((row) => [row.id, row]))
  const project = isProjectListQuery(query)
  const zoneColumns = list.columns.some(
    (column) => fieldColumnIdOf(column.id) !== null || fieldSourceColumnIdOf(column.id) !== null,
  )
  const entries: MarkupsListEntry[] = []
  return chunkedListJob(
    rows.map((row) => row.id),
    async (chunk) => {
      const got = query.listEntries({ ids: chunk, customColumns: list.customColumns })
      const wanted = project
        ? chunk.filter((id) => {
            const row = byId.get(id)
            return !!row && rowNeedsRecord(row, perPoint, zoneColumns)
          })
        : []
      const full = wanted.length
        ? new Map((await query.records(wanted)).map((record) => [record.id, record]))
        : null
      for (const entry of got) {
        const record = full?.get(entry.markup.id)
        entries.push(record ? { ...entry, markup: record } : entry)
      }
    },
    () => markupsListCsv(markupsListEntriesTable(entries, setup, list, { perPoint })),
    options,
  )
}
