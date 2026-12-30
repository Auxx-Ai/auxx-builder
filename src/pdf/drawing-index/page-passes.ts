/**
 * The drawing index's passes over one page as pure functions of its text runs and linework (PDF
 * rendering performance plan, `PRP-7` step 2): the analysis job (`./analysis.ts`) reads the page
 * and the store on the main thread and hands the page here, as the `pdf.index-passes` job
 * (`./passes-job.ts`) in its worker (`./page-passes.worker.ts`), or in process where no worker
 * runs (unit tests, Node). The entries come back and are written by the job as before.
 *
 * Only what is worker-safe is imported: the pure readers of `../drawing` and the pass functions of
 * `./passes.ts` and `./regions-pass.ts`, never the store, the readers' sources or the agent tools.
 * A task's result is its value or the message it failed with, so one pass failing leaves the
 * others; the area readings (`grids`, `levels`) stop at the first area that fails, as the readers
 * do.
 */
import type { PdfBox, PdfTextRun } from '../../integrations/pdf'
import type { JobHandler } from '../../jobs'
import type { PageLinework } from '../../integrations/pdf/linework'
import type { GridsReading, LevelsReading, ResolvedScale } from '../agent/drawing-tools'
import { readDimensions } from '../drawing/dimensions'
import { straightLines } from '../drawing/frame'
import { readGrids } from '../drawing/grids'
import { readLevels } from '../drawing/levels'
import { DEFAULT_MARK_PATTERN } from '../drawing/marks'
import { segmentIndex } from '../drawing/segment-index'
import { type DrawingTable, findTables } from '../drawing/table'
import type { SheetIndex, SheetRead } from '../drawing/title-block'
import { type DrawingView, findViews } from '../drawing/views'
import { type CalloutCandidates, readCalloutCandidates } from './callout-resolver'
import {
  type IndexedTag,
  pageScalesOf,
  readTags,
  type ShapesEntry,
  type SpotsEntry,
  shapesEntryOf,
  spotsEntryOf,
  tableEntryId,
  type TagExclusions,
  tagExclusionsOf,
  withVariant,
} from './passes'
import { gridLinesOf, type RegionsEntry, regionsEntryOf } from './regions-pass'
import type { RegionEdgeInput } from './region-edges'

/** A task's result: its value, or the message it failed with. */
export type Attempt<T> = { value: T } | { error: string }

/** One page as the passes read it, page mm. */
export interface PageData {
  sourceIndex: number
  widthMm: number
  heightMm: number
  runs: readonly PdfTextRun[]
  /** Null when it could not be read; `lineworkError` says why. */
  linework: PageLinework | null
  lineworkError: string | null
}

/** One area of a `grids` or `levels` reading (`prepareArea` on the main thread). */
export interface PageArea {
  /** `areaVariant` of the reading. */
  variant: string
  area: PdfBox | null
  scale: ResolvedScale | null
}

/** What to compute of a page (absent: not asked). */
export interface PageTasks {
  sheet: SheetRead
  /** The document's sheet index: the tags read against it. */
  sheets?: SheetIndex
  views?: true
  tables?: true
  /** The raw callouts pass: of the page alone, resolved when read. */
  callouts?: true
  /** The areas of the page not read yet, in order, and the page's grids entry as stored. */
  grids?: { areas: PageArea[]; stored: Record<string, GridsReading> | null }
  /** The areas of the page not read yet, in order. */
  levels?: PageArea[]
  /**
   * The page's views (the views pass's, null when it failed), for the tags and the passes run on
   * request. With `grids` absent, the stored grids entry gives the bubbles and the gridlines.
   */
  pageViews?: DrawingView[] | null
  storedGrids?: Record<string, GridsReading> | null
  tags?: true
  shapes?: true
  spots?: true
  /** The regions pass, with the Set's edge rules for the page when there are any. */
  regions?: true | { edges?: RegionEdgeInput }
}

/**
 * The input of `pdf.index-passes`: one page's `tasks`, with its `data` the first time. The worker
 * keeps the data of the last page sent with `keep`, so a page's second call sends the tasks alone.
 */
export interface PagePassesInput {
  /** The page's key in the run (a worker keeps one page). */
  key: string
  /** The page; absent, the one kept under `key`. */
  data?: PageData
  /** Keep the data for another call of the page. */
  keep: boolean
  tasks: PageTasks
}

declare module '../../jobs/types' {
  interface JobKinds {
    'pdf.index-passes': { input: PagePassesInput; output: PagePassesOutput }
  }
}

export const INDEX_PASSES_JOB = 'pdf.index-passes' as const

export interface PagePassesOutput {
  /** The page's data is no longer kept (another page came, or a new worker): send it again. */
  missing?: true
  views?: Attempt<DrawingView[]>
  tables?: Attempt<{ tables: DrawingTable[]; ids: string[] }>
  callouts?: Attempt<CalloutCandidates>
  /** One per area in order, up to the first that failed; a string is the reader's refusal. */
  grids?: Attempt<GridsReading | string>[]
  levels?: Attempt<LevelsReading | string>[]
  tags?: Attempt<IndexedTag[]>
  shapes?: Attempt<ShapesEntry>
  spots?: Attempt<SpotsEntry>
  regions?: Attempt<RegionsEntry>
}

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

const attempt = <T>(run: () => T): Attempt<T> => {
  try {
    return { value: run() }
  } catch (error) {
    return { error: messageOf(error) }
  }
}

/** The page's linework, or the error it could not be read with (thrown as the readers do). */
const lineworkOf = (data: PageData): PageLinework => {
  if (!data.linework) throw new Error(data.lineworkError ?? 'The linework could not be read.')
  return data.linework
}

/** The refusal of an area reading without the page's linework (`drawing-tools`' `withLinework`). */
const unreadable = (data: PageData) =>
  `The drawing could not be read: ${data.lineworkError ?? 'no linework'}`

const grow = (b: PdfBox, by: number): PdfBox => ({
  minX: b.minX - by,
  minY: b.minY - by,
  maxX: b.maxX + by,
  maxY: b.maxY + by,
})

/**
 * Grids, dimensions and scale of one area: `gridsOf` of `../agent/drawing-tools.ts` (which the
 * worker cannot import: it brings the agent tools), the same steps; a test holds them equal.
 */
export function areaGrids(
  runs: readonly PdfTextRun[],
  linework: PageLinework,
  area: PdfBox | null,
  scale: ResolvedScale | null,
): GridsReading {
  const index = segmentIndex(linework, area ? { box: grow(area, 200) } : {})
  const dims = readDimensions({
    runs,
    linework,
    ...(area ? { box: area } : {}),
    ratio: scale?.ratio ?? null,
    index,
  })
  const resolved =
    scale ??
    (dims.ratioFromDimensions
      ? { ratio: dims.ratioFromDimensions, source: 'dimensions' as const }
      : null)
  const grids = readGrids({
    runs,
    linework,
    ...(area ? { box: area } : {}),
    dimensions: dims.dimensions,
    ratio: resolved?.ratio ?? null,
    index,
  })
  return { grids, scale: resolved, tooDense: linework.tooDense }
}

/** Reads `areas` in order with `read`, up to the first that fails or is refused. */
function readAreas<R>(
  data: PageData,
  areas: readonly PageArea[],
  read: (linework: PageLinework, area: PageArea) => R,
): Attempt<R | string>[] {
  const out: Attempt<R | string>[] = []
  for (const area of areas) {
    const result = attempt<R | string>(() =>
      data.linework ? read(data.linework, area) : unreadable(data),
    )
    out.push(result)
    if ('error' in result || typeof result.value === 'string') break
  }
  return out
}

/** The grids entry's variants after this call's areas (as `areaReading` adds them). */
function gridsAfter(
  tasks: PageTasks,
  results: readonly Attempt<GridsReading | string>[] | undefined,
): Record<string, GridsReading> {
  let variants = (tasks.grids ? tasks.grids.stored : tasks.storedGrids) ?? {}
  for (const [i, result] of (results ?? []).entries()) {
    if ('error' in result || typeof result.value === 'string') break
    variants = withVariant(variants, tasks.grids!.areas[i].variant, result.value)
  }
  return variants
}

/** The grid bubbles of the page's grids entry: their labels are no element tags. */
function bubblesOf(variants: Record<string, GridsReading>): TagExclusions['bubbles'] {
  const bubbles: { center: { x: number; y: number }; radiusMm: number }[] = []
  for (const reading of Object.values(variants))
    for (const grid of reading?.grids?.grids ?? [])
      for (const center of grid.bubbleCentres)
        bubbles.push({ center, radiusMm: grid.bubbleRadiusMm })
  return bubbles
}

/** Runs `tasks` over the page `data` (see the file comment). */
export function pagePasses(data: PageData, tasks: PageTasks): PagePassesOutput {
  const { sheet, sheets } = tasks
  const out: PagePassesOutput = {}
  const { runs, sourceIndex } = data
  if (tasks.views)
    out.views = attempt(() =>
      findViews({
        runs,
        widthMm: data.widthMm,
        heightMm: data.heightMm,
        lines: straightLines(lineworkOf(data), false),
        titleBlockMm: sheet.titleBlockMm,
        sheet: { title: sheet.title?.text ?? null, scale: sheet.scale },
      }),
    )
  const pageTables = () =>
    findTables({
      runs,
      lines: straightLines(lineworkOf(data), true),
      widthMm: data.widthMm,
      heightMm: data.heightMm,
      excludeMm: sheet.titleBlockMm ? [sheet.titleBlockMm] : [],
    })
  if (tasks.tables)
    out.tables = attempt(() => {
      const tables = pageTables()
      return { tables, ids: tables.map((table) => tableEntryId(sourceIndex, table)) }
    })
  if (tasks.callouts) out.callouts = attempt(() => readCalloutCandidates(runs, sourceIndex))
  if (tasks.grids)
    out.grids = readAreas(data, tasks.grids.areas, (linework, { area, scale }) =>
      areaGrids(runs, linework, area, scale),
    )
  if (tasks.levels)
    out.levels = readAreas(data, tasks.levels, (linework, { area, scale }) => ({
      result: readLevels({
        runs,
        linework,
        ...(area ? { box: area } : {}),
        ratio: scale?.ratio ?? null,
      }),
      tooDense: linework.tooDense,
    }))
  const views = tasks.pageViews ?? []
  const grids = gridsAfter(tasks, out.grids)
  // The tags pass's reading, which the shapes pass reads too.
  const tags =
    tasks.tags || tasks.shapes
      ? attempt(() =>
          readTags(
            runs,
            sourceIndex,
            sheet.titleBlockMm,
            DEFAULT_MARK_PATTERN,
            true,
            tagExclusionsOf(
              sheets!,
              views.map((view) => view.title),
              bubblesOf(grids),
            ),
          ),
        )
      : null
  if (tasks.tags) out.tags = tags!
  // Sizes and lengths at the scale of the view they are in.
  const scales = pageScalesOf(views, sheet)
  if (tasks.shapes)
    out.shapes = attempt(() => {
      const linework = lineworkOf(data)
      if ('error' in tags!) throw new Error(tags.error)
      return shapesEntryOf(linework, tags!.value, sourceIndex, sheet.titleBlockMm, scales)
    })
  if (tasks.spots)
    out.spots = attempt(() =>
      spotsEntryOf(lineworkOf(data), runs, sourceIndex, sheet.titleBlockMm, scales),
    )
  if (tasks.regions)
    out.regions = attempt(() =>
      // Region callouts and openings, with the page's views, scales and gridlines.
      regionsEntryOf(lineworkOf(data), runs, sourceIndex, sheet.titleBlockMm, {
        views,
        scales,
        // RY9, RY10: the page's tables (read here when the tables pass did not run with it).
        tables: out.tables && 'value' in out.tables ? out.tables.value.tables : pageTables(),
        gridLines: gridLinesOf({ variants: grids }),
        ...(typeof tasks.regions === 'object' && tasks.regions.edges
          ? { edges: tasks.regions.edges }
          : {}),
      }),
    )
  return out
}

/** A handler of `pdf.index-passes` with its own kept page (one per worker). */
export function createPagePassesJob(): JobHandler<'pdf.index-passes'> {
  let kept: { key: string; data: PageData } | null = null
  return (input) => {
    const data = input.data ?? (kept?.key === input.key ? kept.data : null)
    kept = data && input.keep ? { key: input.key, data } : null
    if (!data) return { missing: true }
    return pagePasses(data, input.tasks)
  }
}

/** The handler the worker serves, and the main thread runs where no worker does. */
export const pagePassesJob = createPagePassesJob()
