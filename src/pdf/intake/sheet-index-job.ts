/**
 * The `pdf.sheet-index` job (perf/sheet-parse-once): the drawing index's linework passes of a
 * sheet file and its stored picture, from one parse of each page, at intake, in a worker. Intake
 * has read the file's text (`pdf.text-scan`) and run the sheet pass over the volume; this job reads
 * the linework once (`readSheetPages`, which draws the picture from the same operator list), then
 * runs the passes the background queue would (`./index-queue.ts`, `QUEUED_PASSES`): the views with
 * the tables, then the grids and levels in the page and each view (`sheetFileAreas`, the areas of
 * `analysis.ts`), and the tags against the views and grids. The entries are written on the main
 * thread (`writeSheetIndexOutput`), as the analysis writes them, so the queue finds them current
 * and parses nothing.
 *
 * **In two steps**: the background queue runs `passes: 'views'` first (the views alone, no
 * picture), then `'rest'` in a later item (the tables, grids, levels and tags against the views
 * stored by the first, and the picture), the file read again for it. Absent: everything in one
 * read, as before.
 *
 * Only the results cross back: the linework stays in the worker.
 */
import type { PdfTextRun } from '../../integrations/pdf'
import type { PdfSheetPreview } from '../../integrations/pdf'
import type { JobHandler } from '../../jobs'
import type { SheetIndex, SheetRead } from '../drawing/title-block'
import type { DrawingView } from '../drawing/views'
import { sheetFileAreas } from '../drawing-index/page-areas'
import {
  type Attempt,
  type PageArea,
  type PageData,
  type PagePassesOutput,
  pagePasses,
} from '../drawing-index/page-passes'

/** One page of the file to index: its size, its text and its reading by the volume's sheet pass. */
export interface SheetIndexJobPage {
  sourceIndex: number
  widthMm: number
  heightMm: number
  runs: readonly PdfTextRun[]
  sheet: SheetRead
  /** The page's stored views, for `passes: 'rest'` (absent: no grids, levels or tags read). */
  views?: DrawingView[]
}

/** Which passes a run reads (see the file comment); absent: all. */
export type SheetIndexJobPasses = 'views' | 'rest'

export interface SheetIndexJobInput {
  /** The sheet file's bytes (transferred). */
  bytes: Uint8Array
  pages: SheetIndexJobPage[]
  /** The file's sheet index (the tags are read against it). */
  sheets: SheetIndex
  /** The stored picture's longer side, device pixels. */
  previewLongEdgePx: number
  /** Which passes (see the file comment); absent: all. */
  passes?: SheetIndexJobPasses
}

/** What the passes made of one page (the areas with the grids and levels read in them). */
export interface SheetIndexJobPageOutput {
  sourceIndex: number
  views?: Attempt<DrawingView[]>
  tables?: PagePassesOutput['tables']
  tags?: PagePassesOutput['tags']
  grids?: { areas: PageArea[]; results: NonNullable<PagePassesOutput['grids']> }
  levels?: { areas: PageArea[]; results: NonNullable<PagePassesOutput['levels']> }
  preview: PdfSheetPreview | null
  /** Why the linework could not be read (the passes reading it failed with it). */
  lineworkError: string | null
}

export interface SheetIndexJobOutput {
  pages: SheetIndexJobPageOutput[]
}

declare module '../../jobs/types' {
  interface JobKinds {
    'pdf.sheet-index': { input: SheetIndexJobInput; output: SheetIndexJobOutput }
  }
}

export const SHEET_INDEX_JOB = 'pdf.sheet-index' as const

/** Runs the passes over one page read (see the file comment). */
export function sheetPagePasses(
  data: PageData,
  page: SheetIndexJobPage,
  sheets: SheetIndex,
  passes?: SheetIndexJobPasses,
): Omit<SheetIndexJobPageOutput, 'preview' | 'lineworkError'> {
  const first = pagePasses(data, {
    sheet: page.sheet,
    ...(passes !== 'rest' ? { views: true as const } : {}),
    ...(passes !== 'views' ? { tables: true as const } : {}),
  })
  const out: Omit<SheetIndexJobPageOutput, 'preview' | 'lineworkError'> = {
    sourceIndex: page.sourceIndex,
    ...(first.views ? { views: first.views } : {}),
    ...(first.tables ? { tables: first.tables } : {}),
  }
  if (passes === 'views') return out
  const views =
    passes === 'rest'
      ? (page.views ?? null)
      : first.views && 'value' in first.views
        ? first.views.value
        : null
  if (!views) return out
  const areas = sheetFileAreas(views, data.runs)
  const second = pagePasses(data, {
    sheet: page.sheet,
    sheets,
    pageViews: views,
    storedGrids: null,
    grids: { areas: areas.grids, stored: null },
    levels: areas.levels,
    tags: true,
  })
  return {
    ...out,
    ...(second.grids ? { grids: { areas: areas.grids, results: second.grids } } : {}),
    ...(second.levels ? { levels: { areas: areas.levels, results: second.levels } } : {}),
    ...(second.tags ? { tags: second.tags } : {}),
  }
}

export const sheetIndexJob: JobHandler<'pdf.sheet-index'> = async (input, { signal }) => {
  const { readSheetPages } = await import('../../integrations/pdf')
  const read = await readSheetPages(
    input.bytes,
    input.pages.map((page) => page.sourceIndex),
    // No picture in the views step (WO7): it comes with the later one.
    { previewLongEdgePx: input.passes === 'views' ? 0 : input.previewLongEdgePx, signal },
  )
  const pages = input.pages.map((page, i): SheetIndexJobPageOutput => {
    const sheetPage = read[i]!
    const data: PageData = {
      sourceIndex: page.sourceIndex,
      widthMm: page.widthMm,
      heightMm: page.heightMm,
      runs: page.runs,
      linework: sheetPage.linework,
      lineworkError: sheetPage.lineworkError,
    }
    return {
      ...sheetPagePasses(data, page, input.sheets, input.passes),
      preview: sheetPage.preview,
      lineworkError: sheetPage.lineworkError,
    }
  })
  return { pages }
}
