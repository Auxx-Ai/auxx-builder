/**
 * The shared sheet picker's model: entries, filter, groups, the flat rows shown, the typed range
 * and the ticks. Pure, no React.
 *
 * - **An entry** (`SheetPickerEntry`) is a sheet at its current revision, or a page of a plain PDF
 *   (`./entries.ts` builds them, in the order of the Sheets section or of the document). Its id is
 *   the register's sheet id, or the page's id on a plain PDF.
 * - **The filter** has its own state, never the Sheets section's: words over number, title,
 *   discipline, level and view names (every word must match), the discipline chips, Level and Issue,
 *   and a sheet collection (`collection`).
 *   A typed range (`typedSheetRange`, read by `parsePageTargetRange`) restricts the list instead of
 *   the words.
 * - **A row** is what the list draws: an entry, one view of it, or an entry whose views open under
 *   it (`hasViews`; SPK2). A sheet with one view is one row with that view; in Icons each view is its
 *   own row. A word only a view's name holds opens that sheet.
 * - **Groups** by discipline or level with the current one first, or none, after an optional Likely
 *   group (hidden while searching) of entries that pass the filter, with their reasons (SPK11).
 * - **Ticks** are entry ids: they survive search and filters (SPK6). Refused rows are never ticked
 *   (SPK8); whether an entry is refused is the caller's, as `isRefused`.
 */
import { naturalCollator } from '../../units/collation'
import { parsePageTargetRange } from '../commands/page-target'
import { groupLabel } from '../panel/sheets-section/model'

export type SheetPickerGroupBy = 'discipline' | 'level' | 'none'

export interface SheetPickerDiscipline {
  /** The discipline's key (`SetDiscipline`, or `specs`): what the chips filter by. */
  key: string
  /** The chip's short code ("A", "FP"). */
  code: string
  label: string
}

export interface SheetPickerView {
  /** Unique among the entry's views. */
  id: string
  name: string
  /** The drawing index's names of the view, when it came from there (`levelFactsOf`). */
  documentId?: string
  viewId?: string
}

export interface SheetPickerEntry {
  /** The register's sheet id; on a plain PDF the page's id. */
  id: string
  /** The page's real document: a sheet file's `sf-<sha256>`, else the PDF's id. */
  documentId: string
  /** The current revision's page. */
  pageId: string
  /** The sheet number or page label: the first line, and what a typed range names. */
  number: string
  title: string
  /** Null: no discipline (every page of a plain PDF). */
  discipline: SheetPickerDiscipline | null
  /** The level it is grouped under, or null. */
  level: string | null
  /** Other levels Level finds it by (a typical floor's). */
  alsoAtLevels?: readonly string[]
  /** The issue the current revision came with (SPK4), or null. */
  issue: string | null
  /** Views listed under the sheet (SPK2); absent or empty: the sheet alone is listed. */
  views?: readonly SheetPickerView[]
  /** More words a search finds it by (a level's aliases). */
  keywords?: readonly string[]
  /** A section of a spec book. */
  spec?: boolean
}

export interface SheetPickerRow {
  /** Unique in the list: the entry's id, `<entry id>/<view id>`, or `likely:<entry id>`. */
  key: string
  entry: SheetPickerEntry
  /** The view this row is. */
  view?: SheetPickerView
  /** A sheet row whose views open under it. */
  hasViews?: boolean
  /** A `hasViews` row's views are shown under it. */
  open?: boolean
  /** The row is one of several views of its sheet: its title is the view's name. */
  nested?: boolean
  /** The Likely group's reason. */
  likely?: string
}

export interface SheetPickerGroup {
  id: string
  /** The heading; empty: no heading (the list is not grouped). */
  label: string
  /** The heading's short code ("S", "★"); empty for a level. */
  code: string
  /** Entries in the group. */
  count: number
  rows: readonly SheetPickerRow[]
  open: boolean
}

export interface SheetPickerLikely {
  /** An entry's id; one not listed is left out. */
  id: string
  reason: string
}

export interface SheetPickerFilter {
  query: string
  /** Discipline keys (`NO_DISCIPLINE` for entries without one); empty: every discipline. */
  disciplines: ReadonlySet<string>
  level: string | null
  issue: string | null
  /**
   * Only the entries of this sheet collection (`new Set(SheetCollectionChoice.sheetIds)`), by entry
   * id, a register sheet's id. Empty: nothing passes. Absent or null: All sheets.
   */
  collection?: ReadonlySet<string> | null
}

export const EMPTY_SHEET_PICKER_FILTER: SheetPickerFilter = Object.freeze({
  query: '',
  disciplines: new Set<string>(),
  level: null,
  issue: null,
})

export const NO_DISCIPLINE = 'none'
export const LIKELY_GROUP = 'likely'
const NO_LEVEL = 'No level'
const ALL_GROUP = 'all'

const disciplineKey = (entry: SheetPickerEntry) => entry.discipline?.key ?? NO_DISCIPLINE

export const queryWords = (query: string): string[] =>
  query
    .toLowerCase()
    .split(/\s+/)
    .filter((word) => word.length > 0)

const entryTexts = new WeakMap<SheetPickerEntry, string>()

function entryText(entry: SheetPickerEntry): string {
  let text = entryTexts.get(entry)
  if (text === undefined) {
    text = [
      entry.number,
      entry.title,
      entry.discipline?.label,
      entry.level,
      ...(entry.alsoAtLevels ?? []),
      ...(entry.keywords ?? []),
    ]
      .filter(Boolean)
      .join(' ')
      .toLowerCase()
    entryTexts.set(entry, text)
  }
  return text
}

const hasWords = (text: string, words: readonly string[]) =>
  words.every((word) => text.includes(word))

/** Every word is in the entry's own text, or in that and the name of one of its views. */
function matchesWords(entry: SheetPickerEntry, words: readonly string[]): boolean {
  const text = entryText(entry)
  return (
    hasWords(text, words) ||
    (entry.views ?? []).some((view) => hasWords(`${text} ${view.name.toLowerCase()}`, words))
  )
}

/** The entries that pass `filter`; with a typed range (`range`), its entries instead of the words. */
export function filterSheetPickerEntries(
  entries: readonly SheetPickerEntry[],
  filter: SheetPickerFilter,
  range: ReadonlySet<string> | null = null,
): SheetPickerEntry[] {
  const words = range ? [] : queryWords(filter.query)
  return entries.filter(
    (entry) =>
      (!range || range.has(entry.id)) &&
      (filter.disciplines.size === 0 || filter.disciplines.has(disciplineKey(entry))) &&
      (!filter.level ||
        entry.level === filter.level ||
        !!entry.alsoAtLevels?.includes(filter.level)) &&
      (!filter.issue || entry.issue === filter.issue) &&
      (!filter.collection || filter.collection.has(entry.id)) &&
      matchesWords(entry, words),
  )
}

/**
 * The entry ids a typed range names, in list order; null when the query is not one (no separator,
 * an unknown label, numbers out of range): then it is a search. A range by number counts the
 * entries in order.
 */
export function typedSheetRange(
  query: string,
  entries: readonly Pick<SheetPickerEntry, 'id' | 'number'>[],
): string[] | null {
  // One number or label with no separator is a range only when it is a whole label ("2" on a plain
  // PDF, "S201"); anything else stays a search.
  if (!/[,;\-–]/.test(query)) {
    const exact = entries.find((entry) => entry.number === query.trim())
    return exact ? [exact.id] : null
  }
  const parsed = parsePageTargetRange(
    query,
    entries.map((entry) => ({ label: entry.number })),
  )
  if (!parsed.ok || parsed.indexes.length === 0) return null
  return parsed.indexes.map((index) => entries[index]!.id)
}

export interface SheetPickerFacets {
  disciplines: readonly (SheetPickerDiscipline & { count: number })[]
  levels: readonly string[]
  issues: readonly string[]
}

/** `found` in `order`, then the others in natural order. */
function ordered(found: ReadonlySet<string>, order: readonly string[] = []): string[] {
  const listed = order.filter((each) => found.has(each))
  const known = new Set(listed)
  return [...listed, ...[...found].filter((each) => !known.has(each)).sort(naturalCollator.compare)]
}

/**
 * What the chips and filter menus offer: the disciplines as the entries first name them, with their
 * counts (none at all when no entry has a discipline: a plain PDF), the levels and the issues.
 */
export function sheetPickerFacets(
  entries: readonly SheetPickerEntry[],
  order: { levelOrder?: readonly string[]; issueOrder?: readonly string[] } = {},
): SheetPickerFacets {
  const disciplines = new Map<string, SheetPickerDiscipline & { count: number }>()
  const levels = new Set<string>()
  const issues = new Set<string>()
  for (const entry of entries) {
    const key = disciplineKey(entry)
    const known = disciplines.get(key)
    if (known) known.count++
    else
      disciplines.set(key, {
        ...(entry.discipline ?? { key, code: '–', label: groupLabel('none') }),
        count: 1,
      })
    if (entry.level) levels.add(entry.level)
    for (const level of entry.alsoAtLevels ?? []) levels.add(level)
    if (entry.issue) issues.add(entry.issue)
  }
  const anyDiscipline = entries.some((entry) => entry.discipline)
  return {
    disciplines: anyDiscipline ? [...disciplines.values()] : [],
    levels: ordered(levels, order.levelOrder),
    issues: ordered(issues, order.issueOrder),
  }
}

function viewRow(entry: SheetPickerEntry, view: SheetPickerView, nested: boolean): SheetPickerRow {
  return { key: `${entry.id}/${view.id}`, entry, view, ...(nested ? { nested } : {}) }
}

/** An entry's rows (SPK2; see the file comment). */
function rowsOfEntry(
  entry: SheetPickerEntry,
  words: readonly string[],
  expanded: ReadonlySet<string>,
  icons: boolean,
): SheetPickerRow[] {
  const views = entry.views ?? []
  const only = views.length === 1 ? views[0] : undefined
  if (views.length === 0) return [{ key: entry.id, entry }]
  if (only) return [viewRow(entry, only, false)]
  if (icons) return views.map((view) => viewRow(entry, view, true))
  // Opened by a search only when a view's name is what matched: not by every word of its title.
  const open =
    expanded.has(entry.id) ||
    (words.length > 0 && !hasWords(entryText(entry), words) && matchesWords(entry, words))
  return [
    { key: entry.id, entry, hasViews: true, open },
    ...(open ? views.map((view) => viewRow(entry, view, true)) : []),
  ]
}

export interface SheetPickerGroupsInput {
  /** The entries that pass the filter. */
  entries: readonly SheetPickerEntry[]
  groupBy: SheetPickerGroupBy
  /** The query's words: the views a search opens; any word leaves Likely out. */
  words?: readonly string[]
  /** A typed range is in force: Likely left out. */
  ranged?: boolean
  /** Sheets whose views are open. */
  expanded?: ReadonlySet<string>
  /** Group ids closed. */
  closed?: ReadonlySet<string>
  /** Icons: each view its own row, no nesting. */
  icons?: boolean
  /** The discipline code whose group comes first. */
  currentCode?: string | null
  /** The level whose group comes first. */
  currentLevel?: string | null
  levelOrder?: readonly string[]
  likely?: readonly SheetPickerLikely[]
}

const NOTHING: ReadonlySet<string> = new Set()

/** The list's groups, empty ones left out (see the file comment). */
export function sheetPickerGroups(input: SheetPickerGroupsInput): SheetPickerGroup[] {
  const {
    entries,
    groupBy,
    words = [],
    expanded = NOTHING,
    closed = NOTHING,
    icons = false,
  } = input
  const groups: SheetPickerGroup[] = []
  const add = (id: string, label: string, code: string, list: readonly SheetPickerEntry[]) =>
    groups.push({
      id,
      label,
      code,
      count: list.length,
      rows: list.flatMap((entry) => rowsOfEntry(entry, words, expanded, icons)),
      open: !closed.has(id),
    })
  if (input.likely?.length && words.length === 0 && !input.ranged) {
    const byId = new Map(entries.map((entry) => [entry.id, entry]))
    const rows = input.likely.flatMap(({ id, reason }): SheetPickerRow[] => {
      const entry = byId.get(id)
      return entry ? [{ key: `${LIKELY_GROUP}:${id}`, entry, likely: reason }] : []
    })
    if (rows.length)
      groups.push({
        id: LIKELY_GROUP,
        label: 'Likely',
        code: '★',
        count: rows.length,
        rows,
        open: !closed.has(LIKELY_GROUP),
      })
  }
  const grouped = new Map<string, SheetPickerEntry[]>()
  const keyOf = (entry: SheetPickerEntry) =>
    groupBy === 'discipline' ? disciplineKey(entry) : (entry.level ?? NO_LEVEL)
  if (groupBy !== 'none')
    for (const entry of entries) {
      const list = grouped.get(keyOf(entry))
      if (list) list.push(entry)
      else grouped.set(keyOf(entry), [entry])
    }
  // Nothing to tell apart (a plain PDF; no level read yet): one list, no heading.
  const flat =
    groupBy === 'none' ||
    (grouped.size === 1 && (grouped.has(NO_DISCIPLINE) || grouped.has(NO_LEVEL)))
  if (flat) {
    if (entries.length) add(ALL_GROUP, '', '', entries)
    return groups
  }
  if (groupBy === 'discipline') {
    const keys = [...grouped.keys()]
    const list = grouped
    const codeOf = (key: string) => list.get(key)![0]!.discipline?.code ?? '–'
    const first = keys.filter((key) => input.currentCode && codeOf(key) === input.currentCode)
    for (const key of [...first, ...keys.filter((each) => !first.includes(each))])
      add(
        key,
        list.get(key)![0]!.discipline?.label ?? groupLabel('none'),
        codeOf(key),
        list.get(key)!,
      )
    return groups
  }
  const levels = ordered(
    new Set([...grouped.keys()].filter((key) => key !== NO_LEVEL)),
    input.levelOrder,
  )
  const first = input.currentLevel && grouped.has(input.currentLevel) ? [input.currentLevel] : []
  for (const key of [
    ...first,
    ...levels.filter((level) => level !== input.currentLevel),
    NO_LEVEL,
  ]) {
    const list = grouped.get(key)
    if (list) add(`level:${key}`, key, '', list)
  }
  return groups
}

/** The rows the list shows, in order: those of open groups. */
export const shownSheetPickerRows = (groups: readonly SheetPickerGroup[]): SheetPickerRow[] =>
  groups.flatMap((group) => (group.open ? group.rows : []))

/** A row's second line: the view's name where the sheet has several, else the sheet's title. */
export const sheetPickerRowTitle = (row: SheetPickerRow): string =>
  row.nested && row.view ? row.view.name : row.entry.title

// ── Ticks (SPK6) ────────────────────────────────────────────────────────────────────────────────

type IsRefused = (entry: SheetPickerEntry) => boolean
export type SheetPickerTicks = ReadonlySet<string>

/** The starting ticks: ids of listed entries that are not refused. */
export function initialSheetPickerTicks(
  entries: readonly SheetPickerEntry[],
  ids: readonly string[],
  isRefused: IsRefused,
): SheetPickerTicks {
  const wanted = new Set(ids)
  return new Set(
    entries.filter((entry) => wanted.has(entry.id) && !isRefused(entry)).map((entry) => entry.id),
  )
}

/** The entries of `rows` tickable, once each, set to `on`: a heading's box, Tick all, a range. */
export function withRowsTicked(
  ticks: SheetPickerTicks,
  rows: readonly Pick<SheetPickerRow, 'entry'>[],
  on: boolean,
  isRefused: IsRefused,
): SheetPickerTicks {
  const next = new Set(ticks)
  for (const { entry } of rows) {
    if (isRefused(entry)) continue
    if (on) next.add(entry.id)
    else next.delete(entry.id)
  }
  return next
}

/**
 * A row's tick flipped: with `anchorKey` (the row last ticked, still shown; Shift-click) every row
 * between the two takes the row's new state, refused rows skipped.
 */
export function withRowToggled(
  ticks: SheetPickerTicks,
  rows: readonly SheetPickerRow[],
  key: string,
  anchorKey: string | null,
  isRefused: IsRefused,
): SheetPickerTicks {
  const at = rows.findIndex((row) => row.key === key)
  const row = rows[at]
  if (!row || isRefused(row.entry)) return ticks
  const anchor = anchorKey === null ? -1 : rows.findIndex((each) => each.key === anchorKey)
  const from = anchor < 0 ? at : Math.min(anchor, at)
  const to = anchor < 0 ? at : Math.max(anchor, at)
  return withRowsTicked(ticks, rows.slice(from, to + 1), !ticks.has(row.entry.id), isRefused)
}

/** The ids of a typed range added to the ticks, refused ones left out. */
export function withRangeTicked(
  ticks: SheetPickerTicks,
  entries: readonly SheetPickerEntry[],
  ids: readonly string[],
  isRefused: IsRefused,
): SheetPickerTicks {
  return new Set([...ticks, ...initialSheetPickerTicks(entries, ids, isRefused)])
}

/** A heading's check box: none of its tickable rows, all of them, or some (false with none at all). */
export function rowsTickState(
  rows: readonly Pick<SheetPickerRow, 'entry'>[],
  ticks: SheetPickerTicks,
  isRefused: IsRefused,
): boolean | 'indeterminate' {
  const ids = new Set(rows.filter(({ entry }) => !isRefused(entry)).map(({ entry }) => entry.id))
  let on = 0
  for (const id of ids) if (ticks.has(id)) on++
  return on === 0 ? false : on === ids.size ? true : 'indeterminate'
}

/** The tickable entries among `rows`, once each. */
export function tickableRowCount(
  rows: readonly Pick<SheetPickerRow, 'entry'>[],
  isRefused: IsRefused,
): number {
  return new Set(rows.filter(({ entry }) => !isRefused(entry)).map(({ entry }) => entry.id)).size
}

/** The ticked entries, in list order, as picked rows. */
export function tickedSheetPickerRows(
  entries: readonly SheetPickerEntry[],
  ticks: SheetPickerTicks,
): SheetPickerRow[] {
  return entries.filter((entry) => ticks.has(entry.id)).map((entry) => ({ key: entry.id, entry }))
}

/** Whether the footer's action works with `tickCount` ticks; `allowNoTicks`: the caller takes none. */
export const canApplyTicks = (tickCount: number, allowNoTicks: boolean): boolean =>
  tickCount > 0 || allowNoTicks

/** Ticked entries no row shows now ("3 not shown"). */
export function hiddenTickCount(
  ticked: readonly Pick<SheetPickerRow, 'entry'>[],
  shown: readonly Pick<SheetPickerRow, 'entry'>[],
): number {
  const shownIds = new Set(shown.map(({ entry }) => entry.id))
  return ticked.filter(({ entry }) => !shownIds.has(entry.id)).length
}

/** Ticked entries the caller warns about (SPK8: the footer sums them). */
export function warningTickCount(
  ticked: readonly Pick<SheetPickerRow, 'entry'>[],
  warns: (entry: SheetPickerEntry) => boolean,
): number {
  return ticked.filter(({ entry }) => warns(entry)).length
}

/** The entries holding `pageIds` (a Pages or Sheets selection), as starting ticks (SPK6). */
export function entryIdsOfPages(
  entries: readonly SheetPickerEntry[],
  pageIds: readonly string[],
): string[] {
  const wanted = new Set(pageIds)
  return entries.filter((entry) => wanted.has(entry.pageId)).map((entry) => entry.id)
}
