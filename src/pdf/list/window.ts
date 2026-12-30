/**
 * The windowed Markups List, React-free: in project mode the list's rows come from the project
 * index (`SheetQuery.markups`: index rows, no geometry) and the entries (each column's cells) only
 * for the rows on screen (`SheetQuery.listEntries({ ids })`); the full records
 * (`SheetQuery.records`, which loads their sheets) only when an action needs them: going to a
 * markup, editing a cell, deleting.
 *
 * - **Project mode** is a query with `coverage` (`isProjectListQuery`); a file query has none and
 *   the list keeps computing every entry (`markupsListTable`), as before.
 * - **The window** (`windowRange`, `windowRowIds`): the grid rows in view plus an overscan, from the
 *   row height, the scroll offset and the viewport's height.
 * - **The entries cache** (`createListEntryCache`): asks `listEntries` only for rows it does not
 *   hold at this `query.revision` (and these custom columns), drops everything when either changes;
 *   `records` asks the full records the same way, in project mode only.
 * - **Sort on rows** (`sortMarkupRows`): the list's order from `MarkupRow` fields alone (subject,
 *   kind, condition, page, status, layer, author, dates, comment count, quantities, saved custom
 *   values), the same order `sortMarkupsListEntries` gives the entries.
 *
 * **Columns only entries have** (formula and rule custom columns, Zone columns, Label, Scale, Mark,
 * Size, Rotation, Slope, Waste, Warning) and a grouping by a rule column (its value is per zone
 * part): decision: the project list asks the entries of **every** listed row in chunks
 * (`fillListEntries`, a cancellable job of `PROJECT_LIST_CHUNK` ids at a time, yielding between
 * chunks), showing the rows in the default order meanwhile; once every row's entries are held the
 * list is built exactly as in a single PDF (`markupsListEntriesTable`). The entries stay held only
 * while that sort or grouping is chosen and the revision lasts. Lists of up to
 * `PROJECT_LIST_FULL_ENTRIES` rows ask every entry at once and are exact from the start.
 */
import { naturalCollator } from '../../units/collation'
import { isMeasurementKind } from '../model/measurement'
import type { PdfDocument } from '../model/document'
import type { PdfMarkup } from '../model/markup'
import {
  customColumnIdOf,
  isBuiltinGrouping,
  isBuiltinListColumn,
  type PdfCustomColumn,
  type PdfMarkupsListGroupBy,
  type PdfMarkupsListSetup,
} from '../model/markups-list'
import type { ListEntriesOptions, MarkupRow, SheetQuery } from '../store/types'
import { isQuantityColumn, MARKUP_KIND_NAMES } from './columns'
import { formatCustomNumber } from './custom-columns'
import type { MarkupsListEntry } from './entries'

/** Ids per `listEntries` / `records` call of a job (CSV, entries of every row). */
export const PROJECT_LIST_CHUNK = 500

/** Up to this many listed rows the project list asks every entry at once (exact from the start). */
export const PROJECT_LIST_FULL_ENTRIES = 5000

/** Rows rendered and asked for above and below the viewport. */
export const LIST_WINDOW_OVERSCAN = 20

/** Whether the list reads a project (SH13: windowed): a project query reports its `coverage`. */
export const isProjectListQuery = (query: SheetQuery): boolean => query.coverage !== undefined

// ── The window ──────────────────────────────────────────────────────────────────────────────────

export interface WindowInput {
  /** Rows in the grid. */
  count: number
  /** Px per row (every row has the same height). */
  rowHeight: number
  /** The scroll element's `scrollTop`. */
  scrollTop: number
  /** The scroll element's `clientHeight`. */
  viewportHeight: number
  /** Rows added before and after (default `LIST_WINDOW_OVERSCAN`). */
  overscan?: number
  /** Px above the first row inside the scroll element (the sticky header strip). */
  headerHeight?: number
}

/** A range of row indexes: `start` included, `end` excluded (`start === end`: none). */
export interface WindowRange {
  start: number
  end: number
}

/** The rows in view plus the overscan, clamped to the rows there are. */
export function windowRange(input: WindowInput): WindowRange {
  const { count, rowHeight } = input
  if (count <= 0 || rowHeight <= 0) return { start: 0, end: 0 }
  const overscan = Math.max(0, input.overscan ?? LIST_WINDOW_OVERSCAN)
  const top = Math.max(0, input.scrollTop - (input.headerHeight ?? 0))
  const first = Math.min(count - 1, Math.floor(top / rowHeight))
  const shown = Math.max(1, Math.ceil(Math.max(0, input.viewportHeight) / rowHeight) + 1)
  return {
    start: Math.max(0, first - overscan),
    end: Math.min(count, first + shown + overscan),
  }
}

/** The row ids (`rowId`, once each, in order) of the grid rows in `range`. */
export function windowRowIds(
  rows: readonly { rowId?: string }[],
  range: WindowRange,
): readonly string[] {
  const ids = new Set<string>()
  for (let i = Math.max(0, range.start); i < Math.min(rows.length, range.end); i++) {
    const id = rows[i]?.rowId
    if (id) ids.add(id)
  }
  return [...ids]
}

// ── The entries cache ───────────────────────────────────────────────────────────────────────────

/** The entries and full records held for one query revision (see the file comment). */
export interface ListEntryCache {
  /** The revision held (null: nothing yet). */
  readonly revision: string | null
  /** Entries held. */
  readonly size: number
  /** The entry of a row, when held at the revision last asked. */
  get(id: string): MarkupsListEntry | undefined
  /** Of `ids`, those not held at `query.revision` (with `options.customColumns`). */
  missing(query: SheetQuery, ids: readonly string[], options?: ListEntriesOptions): string[]
  /**
   * Asks `query.listEntries` for the rows of `ids` not held yet (nothing when all are) and returns
   * how many it added.
   */
  load(query: SheetQuery, ids: readonly string[], options?: ListEntriesOptions): number
  /**
   * The full records of `ids` (project mode: `query.records` for those not held, which loads their
   * sheets); null in file mode, where the document holds them and nothing is asked.
   */
  records(query: SheetQuery, ids: readonly string[]): Promise<readonly PdfMarkup[] | null>
}

/** An empty cache; it fills as the window moves and empties on a new revision. */
export function createListEntryCache(): ListEntryCache {
  let revision: string | null = null
  let columns: readonly PdfCustomColumn[] | undefined
  let entries = new Map<string, MarkupsListEntry>()
  let records = new Map<string, PdfMarkup>()
  let recordsRevision: string | null = null
  const sync = (query: SheetQuery, options: ListEntriesOptions = {}) => {
    if (revision === query.revision && columns === options.customColumns) return
    revision = query.revision
    columns = options.customColumns
    entries = new Map()
  }
  const cache: ListEntryCache = {
    get revision() {
      return revision
    },
    get size() {
      return entries.size
    },
    get: (id) => entries.get(id),
    missing(query, ids, options) {
      sync(query, options)
      return ids.filter((id) => !entries.has(id))
    },
    load(query, ids, options = {}) {
      const missing = cache.missing(query, ids, options)
      if (!missing.length) return 0
      const before = entries.size
      for (const entry of query.listEntries({ ...options, ids: missing }))
        entries.set(entry.rowId, entry)
      return entries.size - before
    },
    async records(query, ids) {
      if (!isProjectListQuery(query)) return null
      if (recordsRevision !== query.revision) {
        recordsRevision = query.revision
        records = new Map()
      }
      const missing = ids.filter((id) => !records.has(id))
      if (missing.length) {
        const asked = query.revision
        const found = await query.records(missing)
        if (recordsRevision === asked) for (const record of found) records.set(record.id, record)
        else return found.filter((record) => ids.includes(record.id))
      }
      return ids.flatMap((id) => {
        const record = records.get(id)
        return record ? [record] : []
      })
    },
  }
  return cache
}

// ── Jobs ────────────────────────────────────────────────────────────────────────────────────────

/** A background job over the list's rows (SH13): progress, cancel, its result. */
export interface ListJob<T> {
  progress(): { done: number; total: number }
  /** Stops at the next chunk; `finished` rejects with `ListJobCancelled`. */
  cancel(): void
  readonly cancelled: boolean
  readonly finished: Promise<T>
}

/** The rejection of a cancelled job. */
export class ListJobCancelled extends Error {
  constructor() {
    super('Canceled.')
    this.name = 'ListJobCancelled'
  }
}

export interface ListJobOptions {
  /** Ids per chunk (default `PROJECT_LIST_CHUNK`). */
  chunk?: number
  /** After each chunk. */
  onProgress?: (progress: { done: number; total: number }) => void
}

/** Lets the event loop run between chunks (input, paint). */
const yieldToEventLoop = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

/**
 * Runs `work` over `ids` in chunks, yielding to the event loop between them, then `finish`. One
 * chunk runs at a time; a cancel stops before the next.
 */
export function chunkedListJob<T>(
  ids: readonly string[],
  work: (chunk: readonly string[]) => void | Promise<void>,
  finish: () => T,
  options: ListJobOptions = {},
): ListJob<T> {
  const size = Math.max(1, Math.floor(options.chunk ?? PROJECT_LIST_CHUNK))
  let done = 0
  let cancelled = false
  const total = ids.length
  const run = async (): Promise<T> => {
    for (let at = 0; at < total; at += size) {
      if (at > 0) await yieldToEventLoop()
      if (cancelled) throw new ListJobCancelled()
      const chunk = ids.slice(at, at + size)
      await work(chunk)
      done += chunk.length
      options.onProgress?.({ done, total })
    }
    if (cancelled) throw new ListJobCancelled()
    return finish()
  }
  // Started on the next turn, so a caller can hold the job (and cancel it) before any chunk runs.
  const finished = yieldToEventLoop().then(run)
  return {
    progress: () => ({ done, total }),
    cancel: () => {
      cancelled = true
    },
    get cancelled() {
      return cancelled
    },
    finished,
  }
}

/** The entries of every row of `ids` into `cache`, `PROJECT_LIST_CHUNK` at a time (a job). */
export function fillListEntries(
  query: SheetQuery,
  cache: ListEntryCache,
  ids: readonly string[],
  entriesOptions: ListEntriesOptions = {},
  options: ListJobOptions = {},
): ListJob<void> {
  return chunkedListJob(
    ids,
    (chunk) => {
      cache.load(query, chunk, entriesOptions)
    },
    () => undefined,
    options,
  )
}

// ── Sort and group on rows ──────────────────────────────────────────────────────────────────────

/** The names a row's cells show (`MarkupsListEntry.text`), from the setup and the pages. */
export interface MarkupRowNames {
  statuses: ReadonlyMap<string, { name: string; rank: number }>
  layers: ReadonlyMap<string, { name: string; rank: number }>
  /** Measurement type (condition) names by id. */
  types: ReadonlyMap<string, string>
  /** Page labels by page id. */
  pages: ReadonlyMap<string, string>
}

/** The names of `setup` (statuses, layers, conditions) and of `pages` (every page's label). */
export function markupRowNames(
  setup: PdfDocument,
  pages: readonly { id: string; label: string }[],
): MarkupRowNames {
  return {
    statuses: new Map(setup.markupStatuses.map((s, rank) => [s.id, { name: s.name, rank }])),
    layers: new Map(setup.layers.map((l, rank) => [l.id, { name: l.name, rank }])),
    types: new Map(setup.records.measurementTypes.map((type) => [type.id, type.name])),
    pages: new Map(pages.map((page) => [page.id, page.label])),
  }
}

/** A row's text in the built-in columns rows know ('' for none), as its entry's `text`. */
export function markupRowText(
  row: MarkupRow,
  column: 'subject' | 'kind' | 'type' | 'page' | 'status' | 'layer' | 'author',
  names: MarkupRowNames,
): string {
  switch (column) {
    case 'subject':
      return row.subject
    case 'kind':
      return MARKUP_KIND_NAMES[row.kind]
    case 'type':
      return row.typeId !== null && isMeasurementKind(row.kind)
        ? (names.types.get(row.typeId) ?? '')
        : ''
    case 'page':
      return names.pages.get(row.pageId) ?? ''
    case 'status':
      return names.statuses.get(row.statusId)?.name ?? row.statusId
    case 'layer':
      return names.layers.get(row.layerId)?.name ?? row.layerId
    case 'author':
      return row.author
  }
}

/** The built-in columns a row sorts by without its entry. */
const ROW_TEXT_COLUMNS = new Set(['subject', 'kind', 'type', 'status', 'layer', 'author'])
const ROW_OTHER_COLUMNS = new Set(['date', 'modified', 'comments', 'page'])

/**
 * Whether sorting by `column` needs every row's entry (see the file comment): formula and rule
 * custom columns, field columns and the built-in columns rows do not hold.
 */
export function rowSortNeedsEntries(
  column: string,
  customColumns: readonly PdfCustomColumn[],
): boolean {
  if (isBuiltinListColumn(column))
    return !(
      isQuantityColumn(column) ||
      ROW_TEXT_COLUMNS.has(column) ||
      ROW_OTHER_COLUMNS.has(column)
    )
  const id = customColumnIdOf(column)
  if (id === null) return true // a field column: the values an object's parts hold
  const custom = customColumns.find((each) => each.id === id)
  return !custom || custom.kind === 'formula' || custom.kind === 'rule'
}

/**
 * Whether grouping by `groupBy` needs every row's entry: a rule column (its bands are per zone
 * part, and a markup across bands is listed in each).
 */
export function rowGroupingNeedsEntries(
  groupBy: PdfMarkupsListGroupBy,
  customColumns: readonly PdfCustomColumn[],
): boolean {
  if (isBuiltinGrouping(groupBy)) return false
  const id = customColumnIdOf(groupBy)
  const custom = customColumns.find((each) => each.id === id)
  return custom?.kind === 'rule' || custom?.kind === 'formula'
}

/** Whether the setup's sort or grouping needs every row's entry. */
export const listNeedsEveryEntry = (setup: PdfMarkupsListSetup): boolean =>
  (setup.sort !== null && rowSortNeedsEntries(setup.sort.columnId, setup.customColumns)) ||
  rowGroupingNeedsEntries(setup.groupBy, setup.customColumns)

/** A row's saved custom value as its cell sorts and shows it (text, choice, number; whole row). */
export function markupRowCustomValue(
  row: MarkupRow,
  column: PdfCustomColumn,
): string | number | null {
  const value = row.customValues[column.id]
  if (column.kind === 'number') return typeof value === 'number' ? value : null
  if (column.kind === 'text' || column.kind === 'choice')
    return typeof value === 'string' && value ? value : null
  return null
}

/**
 * The key a column sorts a row by (`sortKey` of `table.ts` over entries): a number, a text, or
 * null (sorted last); `undefined` when the row does not hold it (`rowSortNeedsEntries`).
 */
export function markupRowSortKey(
  row: MarkupRow,
  column: string,
  names: MarkupRowNames,
  customColumns: readonly PdfCustomColumn[],
): number | string | null | undefined {
  if (!isBuiltinListColumn(column)) {
    const id = customColumnIdOf(column)
    const custom = id === null ? undefined : customColumns.find((each) => each.id === id)
    if (!custom || custom.kind === 'formula' || custom.kind === 'rule') return undefined
    return markupRowCustomValue(row, custom)
  }
  if (isQuantityColumn(column)) return row.quantities[column] ?? null
  switch (column) {
    case 'date':
      return row.createdAt
    case 'modified':
      return row.modifiedAt
    case 'comments':
      // A note's text, else the replies counted (as `sortKey`).
      return row.note?.text || row.commentCount
    case 'page':
      return row.pageIndex
    case 'subject':
    case 'kind':
    case 'type':
    case 'status':
    case 'layer':
    case 'author':
      return markupRowText(row, column, names) || null
    default:
      return undefined
  }
}

/** Creation, then the global order (`byCreation` of `table.ts`: ties by record order). */
export const byRowCreation = (a: MarkupRow, b: MarkupRow): number =>
  a.createdAt === b.createdAt ? a.order - b.order : a.createdAt < b.createdAt ? -1 : 1

/**
 * `rows` in the setup's order, as `sortMarkupsListEntries` orders their entries: by the sorted
 * column (nulls last), ties and no sort by creation. Null when the column needs the entries
 * (`rowSortNeedsEntries`): the caller lists in the default order and asks every entry.
 */
export function sortMarkupRows(
  rows: readonly MarkupRow[],
  sort: PdfMarkupsListSetup['sort'],
  names: MarkupRowNames,
  customColumns: readonly PdfCustomColumn[],
): MarkupRow[] | null {
  const sorted = [...rows]
  if (!sort) return sorted.sort(byRowCreation)
  if (rowSortNeedsEntries(sort.columnId, customColumns)) return null
  const sign = sort.direction === 'descending' ? -1 : 1
  const keys = new Map(
    sorted.map((row) => [row, markupRowSortKey(row, sort.columnId, names, customColumns) ?? null]),
  )
  return sorted.sort((a, b) => {
    const ka = keys.get(a)!
    const kb = keys.get(b)!
    if (ka === null || kb === null) return ka === kb ? byRowCreation(a, b) : ka === null ? 1 : -1
    const order =
      typeof ka === 'number' && typeof kb === 'number'
        ? ka - kb
        : naturalCollator.compare(String(ka), String(kb))
    return order ? sign * order : byRowCreation(a, b)
  })
}

/** One group of rows (the list's `Group` over rows): key, label, rank, its rows in order. */
export interface MarkupRowGroup {
  key: string
  label: string
  rank: number
  rows: MarkupRow[]
}

/**
 * The sorted rows in groups (`groupEntries` / `groupEntriesByColumn` of `table.ts` for what rows
 * hold): the built-in groupings and text, choice and number columns' saved values; null for "none",
 * a column that is gone, or one that needs the entries (`rowGroupingNeedsEntries`).
 */
export function groupMarkupRows(
  rows: readonly MarkupRow[],
  groupBy: PdfMarkupsListGroupBy,
  names: MarkupRowNames,
  customColumns: readonly PdfCustomColumn[],
): MarkupRowGroup[] | null {
  if (groupBy === 'none') return null
  const groups = new Map<string, MarkupRowGroup>()
  const add = (info: Omit<MarkupRowGroup, 'rows'>, row: MarkupRow) => {
    let group = groups.get(info.key)
    if (!group) groups.set(info.key, (group = { ...info, rows: [] }))
    group.rows.push(row)
  }
  if (isBuiltinGrouping(groupBy)) {
    for (const row of rows) {
      switch (groupBy) {
        case 'subject':
          add({ key: row.subject, label: row.subject, rank: 0 }, row)
          break
        case 'author':
          add({ key: row.author, label: row.author, rank: 0 }, row)
          break
        case 'type': {
          const type = markupRowText(row, 'type', names)
          if (!row.typeId || !isMeasurementKind(row.kind))
            add({ key: '', label: 'No type', rank: 1 }, row)
          else
            add(
              { key: row.typeId, label: `${type} (${MARKUP_KIND_NAMES[row.kind]})`, rank: 0 },
              row,
            )
          break
        }
        case 'page':
          add(
            { key: row.pageId, label: markupRowText(row, 'page', names), rank: row.pageIndex },
            row,
          )
          break
        case 'status':
          add(
            {
              key: row.statusId,
              label: markupRowText(row, 'status', names),
              rank: names.statuses.get(row.statusId)?.rank ?? 1e9,
            },
            row,
          )
          break
        case 'layer':
          add(
            {
              key: row.layerId,
              label: markupRowText(row, 'layer', names),
              rank: names.layers.get(row.layerId)?.rank ?? 1e9,
            },
            row,
          )
          break
      }
    }
  } else {
    const id = customColumnIdOf(groupBy)
    const column = customColumns.find((each) => each.id === id)
    if (!column || rowGroupingNeedsEntries(groupBy, customColumns)) return null
    for (const row of rows) {
      const value = markupRowCustomValue(row, column)
      // A number shows its decimals, as its cell does.
      const label =
        value === null
          ? ''
          : typeof value === 'number'
            ? formatCustomNumber(value, column.decimals)
            : value
      const rank = !label
        ? Number.MAX_SAFE_INTEGER
        : column.kind === 'choice'
          ? (() => {
              const index = column.choices?.indexOf(label) ?? -1
              return index < 0 ? 1e9 : index
            })()
          : 1e9
      add({ key: label ? `value:${label.toLocaleLowerCase()}` : '', label, rank }, row)
    }
  }
  return [...groups.values()].sort(
    (a, b) => a.rank - b.rank || naturalCollator.compare(a.label, b.label),
  )
}
