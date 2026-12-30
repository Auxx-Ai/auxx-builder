/**
 * The drawing index at intake ("text, then the sheet, tags and callouts passes, at about 35 ms per
 * page"): the entries of a sheet file written from the text intake read anyway, keyed per sheet
 * file as every entry is (`indexKey`: `{ assetId: sha256, sourceIndex }`). The rest (views, grids,
 * levels, tables) waits for the background queue (`../drawing-index/sheet-queue.ts`).
 *
 * - **sheet:** the reading of the sheet pass run over the received volume (`readVolumeSheets`), not
 *   of the file alone, stored with the file's own `context` (`sheetContext` of the file's asset id
 *   and page sizes), so the readers and the analysis of the file read it as current.
 * - **callouts:** the raw pass, of the page alone.
 * - **text**: the page's words with their boxes (`textEntryOf`), from the same runs, for the
 *   project's text search (`src/pdf/store/project-text.ts`): no second text extraction.
 * - **tags:** against the file's sheet index (`tagsBasis`), as the analysis of the file would; the
 *   view titles the analysis also leaves out are not known yet at intake (the views pass runs
 *   later), so a view title read as a tag stays until the tags pass runs again.
 *
 * Writes go to the configured derived store (`configureDrawingIndex`); none configured, nothing is
 * written.
 */
import type { PdfTextRun } from '../../integrations/pdf'
import { DEFAULT_MARK_PATTERN } from '../drawing/marks'
import type { SheetIndex, SheetRead, TitleBlockLayout } from '../drawing/title-block'
import { indexKey, openIndexBatch, writeIndexEntry } from '../drawing-index/cache'
import type { CalloutsEntry } from '../drawing-index/callout-resolver'
import type { PageData, PagePassesInput, PagePassesOutput } from '../drawing-index/page-passes'
import { runPagePasses } from '../drawing-index/passes-job'
import { sheetContext, sheetEntryOf, type TagsEntry, tagsBasis } from '../drawing-index/passes'
import { type TextEntry, textEntryOf } from '../drawing-index/text-pass'
import type { PdfDocument } from '../model/document'

/** One page of a sheet file: its sheet reading (with its title blocks) and its text. */
export interface IntakeIndexPage {
  read: SheetRead
  layouts: readonly TitleBlockLayout[]
  runs: readonly PdfTextRun[]
}

let nextKey = 1

/** The sheet index of sheet file `document` from its pages' readings by the volume's sheet pass. */
export function fileSheetIndex(
  document: PdfDocument,
  pages: readonly Pick<IntakeIndexPage, 'read' | 'layouts'>[],
): SheetIndex {
  const reads: SheetRead[] = pages.map((page, i) => ({
    ...page.read,
    pageId: document.pages[i]!.id,
    number: i + 1,
  }))
  const layouts: TitleBlockLayout[] = []
  for (const page of pages)
    for (const layout of page.layouts) if (!layouts.includes(layout)) layouts.push(layout)
  return { layouts, sheets: reads }
}

/**
 * Writes the sheet, text, callouts and (with `tags`) tags entries of the sheet file `document` (its
 * pages in `pages`, in order) in one batch; the passes run in the `pdf.index-passes` job (a worker
 * where there is one, so the page keeps drawing; in process in Node and the unit tests). Returns
 * the pages written.
 */
export async function writeIntakeIndex(
  document: PdfDocument,
  pages: readonly IntakeIndexPage[],
  options: {
    tags: boolean
    signal?: AbortSignal
    /** Default `runPagePasses` (the job). */
    run?: (input: PagePassesInput, signal: AbortSignal) => Promise<PagePassesOutput>
  },
): Promise<number> {
  const signal = options.signal ?? new AbortController().signal
  const run = options.run ?? ((input, at) => runPagePasses(input, { signal: at }))
  const first = document.pages[0]
  if (!first || !indexKey(document, first.id, 'sheet')) return 0
  const context = sheetContext(document.source.assetId, document.pages)
  const sheets = fileSheetIndex(document, pages)
  const reads = sheets.sheets
  const batch = openIndexBatch()
  let written = 0
  try {
    for (const [i, page] of document.pages.entries()) {
      const source = pages[i]!
      await writeIndexEntry(
        indexKey(document, page.id, 'sheet'),
        sheetEntryOf(context, reads[i]!, source.layouts),
      )
      await writeIndexEntry(
        indexKey(document, page.id, 'text'),
        textEntryOf(source.runs, document.pages.length) satisfies TextEntry,
      )
      const data: PageData = {
        sourceIndex: page.sourceIndex,
        widthMm: page.widthMm,
        heightMm: page.heightMm,
        runs: source.runs,
        linework: null,
        lineworkError: 'Not read at intake.',
      }
      const output = await run(
        {
          key: `intake:${nextKey++}`,
          keep: false,
          data,
          tasks: {
            sheet: reads[i]!,
            sheets,
            callouts: true,
            ...(options.tags ? { tags: true as const } : {}),
            pageViews: null,
          },
        },
        signal,
      )
      if (output.callouts && 'value' in output.callouts)
        await writeIndexEntry(
          indexKey(document, page.id, 'callouts'),
          output.callouts.value satisfies CalloutsEntry,
        )
      if (output.tags && 'value' in output.tags)
        await writeIndexEntry(indexKey(document, page.id, 'tags'), {
          pattern: DEFAULT_MARK_PATTERN,
          basis: tagsBasis(sheets),
          tags: output.tags.value,
        } satisfies TagsEntry)
      written++
    }
  } finally {
    await batch.close()
  }
  return written
}
