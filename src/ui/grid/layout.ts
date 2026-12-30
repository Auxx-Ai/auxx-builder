/**
 * Geometry of the grid: which columns a row renders (column virtualization), where frozen columns
 * sit, which column is under a point, and the rectangle of a range. Pure arithmetic over the column
 * offsets (`offsets[c]` is the left edge of column c, the last entry the total width) and, for
 * rows, the grid's one row height.
 */

/** Adjustable: columns rendered beyond each side of the viewport. */
export const COLUMN_OVERSCAN = 2

export interface ColumnWindow {
  /** First and last unfrozen column rendered (inclusive); `end < start` when none. */
  start: number
  end: number
}

/** The last column whose left edge is at or before `x` (binary search). */
export function columnAtX(offsets: readonly number[], x: number): number {
  const last = offsets.length - 2
  if (last < 0) return 0
  let lo = 0
  let hi = last
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1
    if (offsets[mid] <= x) lo = mid
    else hi = mid - 1
  }
  return lo
}

/**
 * The unfrozen columns to render for a viewport at `scrollLeft` that is `width` wide, with
 * `overscan` columns on each side. Frozen columns always render, so the window starts after them.
 */
export function columnWindow(
  offsets: readonly number[],
  scrollLeft: number,
  width: number,
  frozen: number,
  overscan = COLUMN_OVERSCAN,
): ColumnWindow {
  const count = offsets.length - 1
  if (count <= frozen) return { start: frozen, end: frozen - 1 }
  // Unfrozen columns show from the frozen edge on; the frozen columns cover the rest.
  const frozenWidth = offsets[frozen] ?? 0
  const first = columnAtX(offsets, scrollLeft + frozenWidth)
  const last = columnAtX(offsets, scrollLeft + Math.max(width, 0))
  return {
    start: Math.max(frozen, first - overscan),
    end: Math.min(count - 1, last + overscan),
  }
}

/** The columns a row renders: the frozen ones, the window, and a pinned last column. */
export function visibleColumns(
  count: number,
  frozen: number,
  window: ColumnWindow,
  pinEnd = false,
): number[] {
  const out: number[] = []
  for (let c = 0; c < Math.min(frozen, count); c++) out.push(c)
  for (let c = Math.max(window.start, frozen); c <= Math.min(window.end, count - 1); c++)
    out.push(c)
  if (pinEnd && count > frozen && out[out.length - 1] !== count - 1) out.push(count - 1)
  return out
}

/** One run of columns under one band: columns `start`..`end`, inclusive. */
export interface ColumnBandSpan<B> {
  band: B
  start: number
  end: number
  /** Stays in view: the frozen columns' run, or the pinned last column's. */
  stuck?: 'start' | 'end'
}

/**
 * The bands over `columns`: side by side columns of one band id are one span, and a column with no
 * band breaks a run. The frozen edge and a pinned last column break one too, as those stay in view
 * while the rest scrolls.
 */
export function columnBandSpans<B extends { id: string }>(
  columns: readonly { band?: B }[],
  frozen = 0,
  pinEnd = false,
): ColumnBandSpan<B>[] {
  const out: ColumnBandSpan<B>[] = []
  const pinned = pinEnd && columns.length - 1 >= frozen ? columns.length - 1 : -1
  columns.forEach(({ band }, c) => {
    if (!band) return
    const stuck = c === pinned ? 'end' : c < frozen ? 'start' : undefined
    const last = out[out.length - 1]
    if (last && last.end === c - 1 && last.band.id === band.id && last.stuck === stuck) last.end = c
    else out.push({ band, start: c, end: c, ...(stuck ? { stuck } : {}) })
  })
  return out
}

/**
 * The column under a viewport x (from the grid's left edge), frozen columns first. `pinnedEnd` is a
 * pinned last column's width and the viewport's: over it, that column, once it is held at the edge.
 */
export function columnAtViewportX(
  offsets: readonly number[],
  viewportX: number,
  scrollLeft: number,
  frozen: number,
  pinnedEnd?: { width: number; viewport: number },
): number {
  const total = offsets[offsets.length - 1] ?? 0
  if (pinnedEnd && total > pinnedEnd.viewport && viewportX >= pinnedEnd.viewport - pinnedEnd.width)
    return offsets.length - 2
  if (frozen > 0 && viewportX < (offsets[frozen] ?? 0)) return columnAtX(offsets, viewportX)
  return columnAtX(offsets, viewportX + scrollLeft)
}

/**
 * Left and right edges in content coordinates of columns `left`..`right` as seen with the grid at
 * `scrollLeft`: frozen columns move with the scroll (they stay in view); unfrozen columns are cut
 * at the frozen edge they slide under. Null when nothing of them shows.
 *
 * `lead` is a gutter before the columns that stays in place (a row action's, `rowAction`): every
 * edge moves right by it, and unfrozen columns are cut where they slide under it even with no
 * frozen column.
 */
export function columnSpan(
  offsets: readonly number[],
  left: number,
  right: number,
  scrollLeft: number,
  frozen: number,
  lead = 0,
): { left: number; width: number } | null {
  const edge = (c: number) => lead + (c < frozen ? offsets[c] + scrollLeft : offsets[c])
  const frozenEdge = lead + (offsets[frozen] ?? 0) + scrollLeft
  const pinned = frozen > 0 || lead > 0
  let x0 = edge(left)
  const x1 = lead + (right < frozen ? offsets[right + 1] + scrollLeft : offsets[right + 1])
  if (pinned && left >= frozen) x0 = Math.max(x0, frozenEdge)
  if (frozen > 0 && left < frozen && right >= frozen && x1 < frozenEdge)
    return { left: x0, width: frozenEdge - x0 }
  const width = x1 - x0
  return width > 0 ? { left: x0, width } : null
}

/**
 * The scrollLeft that shows column `c` whole in a viewport `width` wide, from `scrollLeft`; frozen
 * columns are always in view, and unfrozen ones must clear the frozen edge.
 */
export function revealColumn(
  offsets: readonly number[],
  c: number,
  scrollLeft: number,
  width: number,
  frozen: number,
): number {
  if (c < frozen) return scrollLeft
  const frozenWidth = offsets[frozen] ?? 0
  const left = offsets[c] ?? 0
  const right = offsets[c + 1] ?? left
  if (left - frozenWidth < scrollLeft) return Math.max(0, left - frozenWidth)
  if (right > scrollLeft + width) return right - width
  return scrollLeft
}

/** The least a frozen column is drawn at when the frozen block gives way (`cappedFrozenWidths`). */
const FROZEN_MIN_PX = 64

/**
 * The columns' widths with the frozen block no wider than `room`: the widest frozen columns give
 * way first, so a narrow code column keeps its width beside a long description. On a phone the
 * saved widths of the frozen columns alone can fill the grid and cover all that scrolls.
 */
export function cappedFrozenWidths(
  widths: readonly number[],
  frozen: number,
  room: number,
): number[] {
  const out = [...widths]
  const count = Math.min(frozen, widths.length)
  const block = widths.slice(0, count)
  if (block.reduce((sum, width) => sum + width, 0) <= room) return out
  // The one cap that makes the block fit: columns under it keep their width.
  let left = room
  let share = count
  let cap = 0
  for (const width of [...block].sort((a, b) => a - b)) {
    cap = left / share
    if (width > cap) break
    left -= width
    share -= 1
  }
  for (let c = 0; c < count; c++)
    out[c] = Math.min(widths[c], Math.max(FROZEN_MIN_PX, Math.floor(cap)))
  return out
}

/** What a second header line adds to the column header row (`columnHeaderHeight`). */
export const SUB_HEADER_LINE_PX = 12

/**
 * The column header row's height: `rowHeight`, or with a second line where any column has a
 * sub-header (`GridColumn.subHeader`: the name above, the quieter word beneath). A grid with none
 * keeps its one-row header.
 */
export function columnHeaderHeight(
  columns: readonly { subHeader?: string }[],
  rowHeight: number,
): number {
  return columns.some((column) => column.subHeader) ? rowHeight + SUB_HEADER_LINE_PX : rowHeight
}

/**
 * The grid's whole header's height over the rows: the band row (one `rowHeight`, where any column
 * has a band) and the column header row (`columnHeaderHeight`). 0 when the host draws its own
 * header and the grid renders none (`DataGridProps.hideColumnHeader`), so the rows start at the
 * top and hit testing, scrolling into view and the rows' places agree with what is drawn.
 */
export function gridHeaderHeight(
  columns: readonly { subHeader?: string; band?: unknown }[],
  rowHeight: number,
  hidden: boolean,
): number {
  if (hidden) return 0
  const bands = columns.some((column) => column.band) ? rowHeight : 0
  return bands + columnHeaderHeight(columns, rowHeight)
}

// Row geometry: every row is `rowHeight` tall (one height per grid), under the header.

/** The row under a viewport y (from the grid's top edge, header included); may be out of range. */
export function rowAtViewportY(
  viewportY: number,
  scrollTop: number,
  rowHeight: number,
  headerHeight: number,
): number {
  return Math.floor((viewportY - headerHeight + scrollTop) / rowHeight)
}

/** The rows Page Up and Down move: a viewport's worth less two, at least one. */
export function pageRowCount(viewportHeight: number, rowHeight: number): number {
  return Math.max(1, Math.floor(viewportHeight / rowHeight) - 2)
}

/** Top and height on the body of rows `top`..`bottom` (inclusive). */
export function rowSpan(
  top: number,
  bottom: number,
  rowHeight: number,
): { top: number; height: number } {
  return { top: top * rowHeight, height: (bottom - top + 1) * rowHeight }
}

/**
 * The scrollTop that shows row `rowIndex` whole in a viewport `viewportHeight` tall (header
 * included), from `scrollTop`. With sticky group headers (`pinnedRows` 1) a row scrolled up into
 * view stops under the pinned header instead of behind it.
 */
export function revealRow(
  rowIndex: number,
  scrollTop: number,
  viewportHeight: number,
  rowHeight: number,
  headerHeight: number,
  pinnedRows = 0,
): number {
  const top = rowIndex * rowHeight
  const view = viewportHeight - headerHeight
  const under = Math.min(rowIndex, pinnedRows) * rowHeight
  if (top - under < scrollTop) return top - under
  if (top + rowHeight > scrollTop + view) return top + rowHeight - view
  return scrollTop
}

/**
 * The room to add below the rows, whose content ends at `contentEnd`, for a viewport
 * `viewportHeight` tall to reach `scrollTop` (`keepRowsInPlace`).
 */
export function rowsHoldHeight(
  scrollTop: number,
  viewportHeight: number,
  contentEnd: number,
): number {
  return Math.max(0, scrollTop + viewportHeight - contentEnd)
}

/**
 * Where a sticky group header can stop (`DataGridProps.stickyGroupHeaders`, `TE-1` of
 * one-table-engine.md): the indexes of the group headers and of the grand total, in order.
 */
export function groupStops(rows: readonly { kind: string }[]): number[] {
  const out: number[] = []
  for (let i = 0; i < rows.length; i++)
    if (rows[i].kind === 'group-header' || rows[i].kind === 'grand-total') out.push(i)
  return out
}

/**
 * The group header pinned under the column header row while row `first` is the first in view:
 * the last group header at or before it (none past the grand total), and `end`, where the next
 * stop starts: the pinned header is drawn sticky inside rows `index`..`end - 1`, so the next group
 * header pushes it up and takes its place.
 */
export function pinnedGroupHeader(
  rows: readonly { kind: string }[],
  stops: readonly number[],
  first: number,
): { index: number; end: number } | null {
  let lo = 0
  let hi = stops.length - 1
  let at = -1
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    if (stops[mid] <= first) {
      at = mid
      lo = mid + 1
    } else hi = mid - 1
  }
  if (at < 0) return null
  const index = stops[at]
  if (rows[index]?.kind !== 'group-header') return null
  return { index, end: stops[at + 1] ?? rows.length }
}

// Column layout: the personal layout over the host's columns.

/** The narrowest a column gets, by a drag, a stored width or Fit width. */
export const MIN_COLUMN_WIDTH = 48
/** The widest Fit width makes a column. */
export const MAX_FIT_WIDTH = 480

/**
 * A person's layout of one grid, kept in local storage per grid key. Every part is optional and an
 * empty part is left out, so what is untouched never masks a later change to the view under it.
 */
export interface PersonalGridLayout {
  /** Column ids in the order shown; absent: the view's (or the host's) order. */
  order?: string[]
  /** Columns hidden here; absent: none beyond the view's. */
  hidden?: string[]
  /** Columns shown here that the view leaves out (estimate views). */
  shown?: string[]
  widths?: Record<string, number>
  frozen?: number
}

const idList = (value: unknown): string[] | undefined => {
  if (!Array.isArray(value)) return undefined
  const ids = [...new Set(value.filter((id): id is string => typeof id === 'string' && !!id))]
  return ids.length ? ids : undefined
}

/** A layout with its empty parts left out (the shape written and compared). */
export function cleanLayout(layout: PersonalGridLayout): PersonalGridLayout {
  const out: PersonalGridLayout = {}
  const order = idList(layout.order)
  const hidden = idList(layout.hidden)
  const shown = idList(layout.shown)
  if (order) out.order = order
  if (hidden) out.hidden = hidden
  if (shown) out.shown = shown
  const widths: Record<string, number> = {}
  for (const [id, width] of Object.entries(layout.widths ?? {}))
    if (typeof width === 'number' && Number.isFinite(width) && width > 0)
      widths[id] = Math.round(width)
  if (Object.keys(widths).length) out.widths = widths
  if (typeof layout.frozen === 'number' && Number.isInteger(layout.frozen) && layout.frozen >= 0)
    out.frozen = layout.frozen
  return out
}

/** A stored layout (any JSON value): what is valid of it, the rest dropped. */
export function parsePersonalLayout(value: unknown): PersonalGridLayout {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
  const v = value as Record<string, unknown>
  const widths =
    v.widths && typeof v.widths === 'object' && !Array.isArray(v.widths)
      ? (v.widths as Record<string, number>)
      : undefined
  return cleanLayout({
    order: v.order as string[],
    hidden: v.hidden as string[],
    shown: v.shown as string[],
    widths,
    frozen: v.frozen as number,
  })
}

export interface ResolvedColumnLayout<C> {
  /** The columns to draw, in order. */
  columns: C[]
  frozen: number
  /** The person's widths of the drawn columns, at least `MIN_COLUMN_WIDTH`. */
  widths: Record<string, number>
}

/**
 * The columns a grid draws: the host's `base` columns (the view's, or its own list) and the `shown`
 * ones of `extra` (columns it may add), less the hidden ones, in the personal order; a column the
 * order does not list (one added to the view later) keeps its place after the column before it in
 * the base. Hiding never leaves no column. The frozen count is the layout's, else the host's, at
 * most the column count.
 */
export function resolveColumnLayout<C extends { id: string }>(
  base: readonly C[],
  layout: PersonalGridLayout | undefined,
  options: { extra?: readonly C[]; frozen?: number } = {},
): ResolvedColumnLayout<C> {
  const byId = new Map<string, C>()
  for (const column of base) byId.set(column.id, column)
  const sequence = [...base]
  for (const id of layout?.shown ?? []) {
    const column = options.extra?.find((entry) => entry.id === id)
    if (column && !byId.has(id)) {
      byId.set(id, column)
      sequence.push(column)
    }
  }
  const hidden = new Set(layout?.hidden ?? [])
  let present = sequence.filter((column) => !hidden.has(column.id))
  if (!present.length) present = sequence
  const presentIds = new Set(present.map((column) => column.id))
  const listed = (layout?.order ?? []).filter((id) => presentIds.has(id))
  const listedSet = new Set(listed)
  const ids = [...listed]
  let previous: string | null = null
  for (const column of present) {
    if (!listedSet.has(column.id)) {
      const at = previous === null ? 0 : ids.indexOf(previous) + 1
      ids.splice(at, 0, column.id)
    }
    previous = column.id
  }
  const columns = ids.map((id) => byId.get(id) as C)
  const widths: Record<string, number> = {}
  for (const id of ids) {
    const width = layout?.widths?.[id]
    if (typeof width === 'number' && Number.isFinite(width))
      widths[id] = Math.max(MIN_COLUMN_WIDTH, width)
  }
  const frozen = Math.max(0, Math.min(layout?.frozen ?? options.frozen ?? 0, columns.length))
  return { columns, frozen, widths }
}

/**
 * Whether the layout's order, hidden or shown set changes what `base` draws (the changed mark of an
 * estimate view); widths and the frozen count never do.
 */
export function hasColumnChanges(
  base: readonly { id: string }[],
  layout: PersonalGridLayout | undefined,
  extra?: readonly { id: string }[],
): boolean {
  if (!layout?.order && !layout?.hidden && !layout?.shown) return false
  const drawn = resolveColumnLayout(base, layout, { extra }).columns
  return drawn.length !== base.length || drawn.some((column, i) => column.id !== base[i].id)
}

/** The layout without its column changes (Reset to view): widths and the frozen count stay. */
export function withoutColumnChanges(layout: PersonalGridLayout): PersonalGridLayout {
  return cleanLayout({ widths: layout.widths, frozen: layout.frozen })
}

/**
 * A column moved from `from` to the gap `slot` (0 before the first column, `ids.length` after the
 * last) of the drawn `ids` with `frozen` frozen. A drag (`crossing`) across the frozen edge freezes
 * or unfreezes the column: one dropped into the frozen block freezes (the count grows by one), one
 * dragged out of it unfreezes, and at the edge a column stays on the side it came from. A keyboard
 * or menu move only reorders: the count stays, so moving the first scrolling column left swaps it
 * with the last frozen one, which then scrolls. At least one column keeps scrolling. `index`: where
 * it lands.
 */
export function moveColumn(
  ids: readonly string[],
  from: number,
  slot: number,
  frozen: number,
  crossing = true,
): { order: string[]; frozen: number; index: number } {
  const order = [...ids]
  if (from < 0 || from >= ids.length) return { order, frozen, index: from }
  const gap = Math.max(0, Math.min(slot, ids.length))
  const wasFrozen = from < frozen
  const intoFrozen = gap < frozen || (gap === frozen && wasFrozen)
  let next = frozen
  if (crossing && wasFrozen && !intoFrozen) next -= 1
  if (crossing && !wasFrozen && intoFrozen) next += 1
  next = Math.max(0, Math.min(next, ids.length - 1))
  const [moved] = order.splice(from, 1)
  const index = gap > from ? gap - 1 : gap
  order.splice(index, 0, moved)
  return { order, frozen: next, index }
}

/**
 * The layout with column `id` hidden here: taken out of `shown` if only shown here. With the
 * `drawn` columns and their frozen count, a frozen column hidden takes the count down by one, so
 * the frozen block keeps the same columns less it and no scrolling column slides in; showing it
 * again does not freeze it again.
 */
export function hideColumn(
  layout: PersonalGridLayout,
  id: string,
  drawn?: { ids: readonly string[]; frozen: number },
): PersonalGridLayout {
  const at = drawn?.ids.indexOf(id) ?? -1
  let frozen = {}
  if (drawn && at >= 0 && at < drawn.frozen) frozen = { frozen: drawn.frozen - 1 }
  // The last scrolling column hidden: one frozen column scrolls, so one still does.
  else if (drawn && at >= 0 && drawn.frozen >= drawn.ids.length - 1)
    frozen = { frozen: Math.max(0, drawn.ids.length - 2) }
  if (layout.shown?.includes(id))
    return cleanLayout({
      ...layout,
      ...frozen,
      shown: layout.shown.filter((entry) => entry !== id),
    })
  return cleanLayout({ ...layout, ...frozen, hidden: [...(layout.hidden ?? []), id] })
}

/** One entry of a Columns picker (`GridToolbar`): a column and whether it is drawn. */
export interface GridColumnChoice {
  id: string
  header: string
  visible: boolean
}

/**
 * The Columns picker's entries over a personal layout (`GridToolbar`, `TE-1` of
 * one-table-engine.md): the host's `base` columns and its `extra` ones, each with whether the
 * layout draws it, in the host's order; `pick` limits them (the takeoff sheet offers its input and
 * member columns only).
 */
export function layoutColumnChoices<C extends { id: string; header: string }>(
  base: readonly C[],
  layout: PersonalGridLayout | undefined,
  options: { extra?: readonly C[]; frozen?: number; pick?(column: C): boolean } = {},
): GridColumnChoice[] {
  const drawn = new Set(resolveColumnLayout(base, layout, options).columns.map((c) => c.id))
  const seen = new Set<string>()
  const out: GridColumnChoice[] = []
  for (const column of [...base, ...(options.extra ?? [])]) {
    if (seen.has(column.id) || (options.pick && !options.pick(column))) continue
    seen.add(column.id)
    out.push({ id: column.id, header: column.header, visible: drawn.has(column.id) })
  }
  return out
}

/**
 * The layout with a picked column shown or hidden, as the header menu's Hide column and Show
 * hidden columns do it (a frozen column hidden takes the frozen count down, see `hideColumn`).
 */
export function toggleLayoutColumn<C extends { id: string }>(
  layout: PersonalGridLayout,
  id: string,
  visible: boolean,
  base: readonly C[],
  options: { extra?: readonly C[]; frozen?: number } = {},
): PersonalGridLayout {
  if (visible)
    return showColumn(
      layout,
      id,
      base.map((column) => column.id),
    )
  const drawn = resolveColumnLayout(base, layout, options)
  return hideColumn(layout, id, {
    ids: drawn.columns.map((column) => column.id),
    frozen: drawn.frozen,
  })
}

/** The layout with column `id` shown: out of `hidden`, or into `shown` when `baseIds` lack it. */
export function showColumn(
  layout: PersonalGridLayout,
  id: string,
  baseIds: readonly string[],
): PersonalGridLayout {
  if (layout.hidden?.includes(id))
    return cleanLayout({ ...layout, hidden: layout.hidden.filter((entry) => entry !== id) })
  if (baseIds.includes(id) || layout.shown?.includes(id)) return layout
  return cleanLayout({ ...layout, shown: [...(layout.shown ?? []), id] })
}

/**
 * The gap between columns nearest a viewport x (0 before the first column, `count` after the
 * last), from the column offsets, so it holds for columns outside the rendered window too: a
 * header drag's drop slot and the freeze line's snap.
 */
export function columnSlotAtViewportX(
  offsets: readonly number[],
  viewportX: number,
  scrollLeft: number,
  frozen: number,
): number {
  const count = offsets.length - 1
  if (count <= 0) return 0
  const c = columnAtViewportX(offsets, viewportX, scrollLeft, frozen)
  const left = slotViewportX(offsets, c, scrollLeft, frozen)
  const right = c < frozen ? offsets[c + 1] : offsets[c + 1] - scrollLeft
  return viewportX < (left + right) / 2 ? c : Math.min(count, c + 1)
}

/** The viewport x of the gap `slot` (see `columnSlotAtViewportX`); frozen edges stay put. */
export function slotViewportX(
  offsets: readonly number[],
  slot: number,
  scrollLeft: number,
  frozen: number,
): number {
  const x = offsets[Math.max(0, Math.min(slot, offsets.length - 1))] ?? 0
  if (frozen > 0 && slot <= frozen) return x
  return Math.max(offsets[frozen] ?? 0, x - scrollLeft)
}

/** The viewport x of column `c`'s right edge: a frozen column's stays put, the others scroll. */
export function columnEdgeViewportX(
  offsets: readonly number[],
  c: number,
  scrollLeft: number,
  frozen: number,
): number {
  const x = offsets[c + 1] ?? 0
  return c < frozen ? x : x - scrollLeft
}

/**
 * The column whose right edge is within `hit` px of a viewport x, or null: the body's resize
 * strip. An edge scrolled under the frozen columns, or past `maxX` (under a column pinned to the
 * end), is not there to grab; of two edges in reach, the nearer.
 */
export function columnEdgeAtViewportX(
  offsets: readonly number[],
  viewportX: number,
  scrollLeft: number,
  frozen: number,
  hit: number,
  maxX = Number.POSITIVE_INFINITY,
): number | null {
  const frozenEdge = offsets[frozen] ?? 0
  let best: number | null = null
  let bestDistance = hit
  for (let c = 0; c < offsets.length - 1; c++) {
    const x = columnEdgeViewportX(offsets, c, scrollLeft, frozen)
    if ((c >= frozen && x <= frozenEdge) || x > maxX) continue
    const distance = Math.abs(viewportX - x)
    if (distance <= bestDistance) {
      best = c
      bestDistance = distance
    }
  }
  return best
}

/** Adjustable: the distinct texts Fit width measures at most (the 10,000-line budget). */
export const FIT_WIDTH_SAMPLE = 2000

/**
 * One text Fit width measures: in the look `kind` names (the header's, or a row slot's with or
 * without the figures font), with `extra` px beside the text (the cell's padding and border, an
 * indent, a toggle, a mark).
 */
export interface FitEntry {
  text: string
  kind: string
  extra: number
}

/**
 * The distinct entries of a Fit width (one per text, look and extra), at most `FIT_WIDTH_SAMPLE`
 * of them, so each is measured once.
 */
export function fitEntries(entries: Iterable<FitEntry>): FitEntry[] {
  const seen = new Map<string, FitEntry>()
  for (const entry of entries) {
    const key = `${entry.kind}\u0000${entry.extra}\u0000${entry.text}`
    if (!seen.has(key)) seen.set(key, entry)
    if (seen.size >= FIT_WIDTH_SAMPLE) break
  }
  return [...seen.values()]
}

/**
 * The width that fits the widest of `entries`, each measured as `measure` gives its text (in its
 * look) plus its extra, rounded up, within `MIN_COLUMN_WIDTH` and `MAX_FIT_WIDTH`.
 */
export function fitColumnWidth(
  entries: readonly FitEntry[],
  measure: (entries: readonly FitEntry[]) => readonly number[],
): number {
  const widths = measure(entries)
  let widest = 0
  entries.forEach((entry, i) => {
    widest = Math.max(widest, (widths[i] ?? 0) + entry.extra)
  })
  return Math.max(MIN_COLUMN_WIDTH, Math.min(MAX_FIT_WIDTH, Math.ceil(widest)))
}
