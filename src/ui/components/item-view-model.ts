/**
 * The layout arithmetic of `ItemView` (item views plan), kept free of React and the DOM so it is
 * unit-tested: tile sizes per size step, columns from the view's width, the lines of a list or grid
 * (optional group headers between them) with their tops, the lines in view, the line of an item,
 * four-way key movement and the drop place in a grid.
 *
 * A line is a group header or one line of items: one item in the lists (`compact`, `list`), up to
 * `columns` items in `icons`. Item indexes count the items in view order (items of a closed group
 * are not in the layout).
 *
 * The sheet bar's layout is its own, at the end of the file: items of one width side by side in
 * every mode, slim group dividers among them.
 */

export type ItemViewMode = 'compact' | 'list' | 'icons'
export type ItemViewSize = 'tiny' | 'small' | 'medium' | 'large'

export const ITEM_VIEW_MODES: readonly ItemViewMode[] = Object.freeze(['compact', 'list', 'icons'])
export const ITEM_VIEW_SIZES: readonly ItemViewSize[] = Object.freeze([
  'tiny',
  'small',
  'medium',
  'large',
])

export const isItemViewMode = (value: unknown): value is ItemViewMode =>
  (ITEM_VIEW_MODES as readonly unknown[]).includes(value)
export const isItemViewSize = (value: unknown): value is ItemViewSize =>
  (ITEM_VIEW_SIZES as readonly unknown[]).includes(value)

/** A section's chosen view (saved per section; item views plan, V4). */
export interface ItemViewChoice {
  mode: ItemViewMode
  size: ItemViewSize
}

/**
 * Tile measures, CSS px. The picture box is square and fixed per size, so captions line up; the
 * caption takes two lines (`CAPTION_LINE_PX` each) whether it needs them or not, so every line of
 * tiles has one pitch.
 */
export const ITEM_TILE = Object.freeze({
  /** Picture box edge per size. */
  boxPx: Object.freeze({ tiny: 36, small: 56, medium: 80, large: 96 } satisfies Record<
    ItemViewSize,
    number
  >),
  /** Padding around the box and the caption inside the tile. */
  padPx: 4,
  /** Space between the box and the caption. */
  captionGapPx: 2,
  /** One caption line (`text-xs leading-4`). */
  captionLinePx: 16,
  captionLines: 2,
  /** Space between two tiles of a line and between two lines. */
  gapPx: 4,
  /** A group header's height in a grid (a compact row, `h-7`). */
  headerPx: 28,
})

/** A tile's least width (its box and padding), CSS px. */
export const itemTileWidth = (size: ItemViewSize): number =>
  ITEM_TILE.boxPx[size] + 2 * ITEM_TILE.padPx

/** A tile's height (box, caption and padding), CSS px. */
export const itemTileHeight = (size: ItemViewSize): number =>
  ITEM_TILE.boxPx[size] +
  2 * ITEM_TILE.padPx +
  ITEM_TILE.captionGapPx +
  ITEM_TILE.captionLines * ITEM_TILE.captionLinePx

/** The columns of tiles that fit in `widthPx` (at least 0). */
export function itemViewColumns(widthPx: number, size: ItemViewSize): number {
  if (!(widthPx > 0)) return 0
  return Math.max(
    0,
    Math.floor((widthPx + ITEM_TILE.gapPx) / (itemTileWidth(size) + ITEM_TILE.gapPx)),
  )
}

/** The mode drawn: Icons with room for fewer than two columns shows as List (plan, "Columns"). */
export function effectiveItemViewMode(mode: ItemViewMode, columns: number): ItemViewMode {
  return mode === 'icons' && columns < 2 ? 'list' : mode
}

/** A group in the layout: its id, its item count and whether its items are shown. */
export interface ItemViewGroupLayout {
  id: string
  count: number
  open: boolean
}

export type ItemViewLine =
  | { kind: 'header'; groupId: string; top: number; height: number }
  /** Items `start` (inclusive) to `end` (exclusive), in view order. */
  | { kind: 'items'; start: number; end: number; top: number; height: number }

export interface ItemViewLayout {
  lines: ItemViewLine[]
  /** Height of every line with the gaps between them, CSS px. */
  height: number
  /** The items laid out (those of open groups). */
  itemCount: number
}

/**
 * The lines of a view: `groups` (null: one run of `count` items without headers) with `columns`
 * items per line (1 for the lists), item lines `linePx` high, headers `headerPx`, `gapPx` between
 * lines.
 */
export function itemViewLayout({
  count,
  groups = null,
  columns,
  linePx,
  headerPx = ITEM_TILE.headerPx,
  gapPx = ITEM_TILE.gapPx,
}: {
  count: number
  groups?: readonly ItemViewGroupLayout[] | null
  columns: number
  linePx: number
  headerPx?: number
  gapPx?: number
}): ItemViewLayout {
  const perLine = Math.max(1, Math.floor(columns))
  const lines: ItemViewLine[] = []
  let top = 0
  let index = 0
  const push = (line: ItemViewLine) => {
    if (lines.length) top += gapPx
    line.top = top
    lines.push(line)
    top += line.height
  }
  const run = (items: number) => {
    for (let at = 0; at < items; at += perLine) {
      const end = index + Math.min(perLine, items - at)
      push({ kind: 'items', start: index, end, top: 0, height: linePx })
      index = end
    }
  }
  if (!groups) run(Math.max(0, count))
  else
    for (const group of groups) {
      push({ kind: 'header', groupId: group.id, top: 0, height: headerPx })
      if (group.open) run(group.count)
    }
  return { lines, height: top, itemCount: index }
}

/** The index of the line holding item `index`, or -1. */
export function lineOfItem(layout: ItemViewLayout, index: number): number {
  return layout.lines.findIndex(
    (line) => line.kind === 'items' && index >= line.start && index < line.end,
  )
}

/**
 * The lines to render, `[start, end)`: those crossing the view (`scrollTop` to `scrollTop +
 * viewportPx`, in the layout's coordinates) and `overscan` lines beyond each edge.
 */
export function linesInView(
  layout: ItemViewLayout,
  scrollTop: number,
  viewportPx: number,
  overscan = 4,
): { start: number; end: number } {
  const { lines } = layout
  if (!lines.length) return { start: 0, end: 0 }
  const bottom = scrollTop + Math.max(0, viewportPx)
  let first = lines.findIndex((line) => line.top + line.height >= scrollTop)
  if (first < 0) first = lines.length - 1
  let last = first
  while (last + 1 < lines.length && lines[last + 1].top <= bottom) last++
  return {
    start: Math.max(0, first - overscan),
    end: Math.min(lines.length, last + 1 + overscan),
  }
}

export type ItemViewKey = 'ArrowUp' | 'ArrowDown' | 'ArrowLeft' | 'ArrowRight' | 'Home' | 'End'

/**
 * The item a key moves to from item `index` (plan, "Keyboard"): left and right step one item
 * within the lines' order (in a grid only), up and down go to the line above or below at the same
 * column (its last item when shorter), skipping headers; Home and End the first and last item.
 * Null when the key leads nowhere (an edge, or left and right in a list).
 */
export function itemViewKeyTarget(
  layout: ItemViewLayout,
  index: number,
  key: ItemViewKey,
  grid: boolean,
): number | null {
  const { itemCount } = layout
  if (!itemCount) return null
  if (key === 'Home') return index === 0 ? null : 0
  if (key === 'End') return index === itemCount - 1 ? null : itemCount - 1
  if (key === 'ArrowLeft' || key === 'ArrowRight') {
    if (!grid) return null
    const next = index + (key === 'ArrowLeft' ? -1 : 1)
    return next < 0 || next >= itemCount ? null : next
  }
  const at = lineOfItem(layout, index)
  if (at < 0) return null
  const line = layout.lines[at] as Extract<ItemViewLine, { kind: 'items' }>
  const column = index - line.start
  const step = key === 'ArrowUp' ? -1 : 1
  for (let i = at + step; i >= 0 && i < layout.lines.length; i += step) {
    const other = layout.lines[i]
    if (other.kind !== 'items') continue
    return Math.min(other.start + column, other.end - 1)
  }
  return null
}

/** A rendered tile's box, viewport px. */
export interface TileBox {
  left: number
  top: number
  width: number
  height: number
}

/**
 * The drop place of a drag in a grid among `tiles` (rendered tiles in order, row by row) for a
 * pointer at `x`, `y` (plan, "Page drag in a grid"): the line under the pointer (the nearest one
 * above or below the tiles), then before the first tile of that line whose middle is right of the
 * pointer, else after the line's last tile. Slot `i` is before tile `i`, `tiles.length` after the
 * last. `marker` is where the vertical insertion line goes, viewport px: its x and the line's span.
 */
export function gridDropSlot(
  tiles: readonly TileBox[],
  x: number,
  y: number,
): { slot: number; marker: { x: number; top: number; height: number } | null } {
  if (!tiles.length) return { slot: 0, marker: null }
  // Lines of tiles: a tile starts a new line when it is not beside the one before.
  const lines: { start: number; end: number; top: number; bottom: number }[] = []
  tiles.forEach((tile, index) => {
    const line = lines[lines.length - 1]
    if (
      line &&
      Math.abs(tile.top - tiles[index - 1].top) < 1 &&
      tile.left > tiles[index - 1].left
    ) {
      line.end = index + 1
      line.bottom = Math.max(line.bottom, tile.top + tile.height)
    } else
      lines.push({ start: index, end: index + 1, top: tile.top, bottom: tile.top + tile.height })
  })
  let line = lines.find((candidate, at) => {
    const next = lines[at + 1]
    // The space between two lines belongs to the upper line down to the middle of the gap.
    const limit = next ? (candidate.bottom + next.top) / 2 : Number.POSITIVE_INFINITY
    return y < limit
  })
  line ??= lines[lines.length - 1]
  let slot = line.end
  for (let index = line.start; index < line.end; index++) {
    const tile = tiles[index]
    if (x < tile.left + tile.width / 2) {
      slot = index
      break
    }
  }
  const before = slot > line.start ? tiles[slot - 1] : null
  const after = slot < line.end ? tiles[slot] : null
  const markerX =
    before && after
      ? (before.left + before.width + after.left) / 2
      : after
        ? after.left
        : before
          ? before.left + before.width
          : x
  return {
    slot,
    marker: { x: markerX, top: line.top, height: line.bottom - line.top },
  }
}

/** How a sheet bar's list runs (SHB10): one line sideways, or wrapped lines scrolling down. */
export type ItemBarFlow = 'row' | 'wrap'

/** The bar's measures, CSS px (the values of `mockups/pdf-sheet-bar.html`). */
export const ITEM_BAR = Object.freeze({
  /** A picture box's height over its width: landscape, a square wastes height (SHB13). */
  boxAspect: 0.72,
  /** Between two lines. */
  lineGapPx: 4,
  /** Between two items, or a divider and an item, of a line. */
  itemGapPx: 4,
  /** The list's padding, both edges together. */
  padPx: 8,
  /** A group divider's width: wrapped, the gutter left of every line (SHB12). */
  dividerPx: 18,
  /** Padding around the box and the caption inside a tile. */
  tilePadPx: 2,
  /** The one-line caption's height. */
  captionPx: 15,
  tinyCaptionPx: 13,
  /** A Compact list item. */
  compactPitchPx: 24,
  compactWidthPx: 150,
  /** A List item: the padding above and below its box, and its width without the box's share. */
  listPadPx: 6,
  listWidthPx: 216,
  listWidthPerBoxPx: 0.35,
})

/** The picture box's height in the bar; its width stays `ITEM_TILE.boxPx` (SHB13). */
export const itemBarBoxHeight = (size: ItemViewSize): number =>
  Math.round(ITEM_TILE.boxPx[size] * ITEM_BAR.boxAspect)

/** The one-line caption's height in the bar. */
export const itemBarCaptionHeight = (size: ItemViewSize): number =>
  size === 'tiny' ? ITEM_BAR.tinyCaptionPx : ITEM_BAR.captionPx

/** A line's height in the bar: the height of every item of the view. */
export function itemBarLinePitch(mode: ItemViewMode, size: ItemViewSize): number {
  if (mode === 'compact') return ITEM_BAR.compactPitchPx
  if (mode === 'list') return itemBarBoxHeight(size) + ITEM_BAR.listPadPx
  return itemBarBoxHeight(size) + itemBarCaptionHeight(size) + 2 * ITEM_BAR.tilePadPx
}

/** An item's width in the bar. */
export function itemBarItemWidth(mode: ItemViewMode, size: ItemViewSize): number {
  if (mode === 'compact') return ITEM_BAR.compactWidthPx
  if (mode === 'list')
    return ITEM_BAR.listWidthPx + ITEM_TILE.boxPx[size] * ITEM_BAR.listWidthPerBoxPx
  return ITEM_TILE.boxPx[size] + 2 * ITEM_BAR.tilePadPx
}

type ItemBarCellKind = { kind: 'header'; groupId: string } | { kind: 'item'; index: number }

/** A placed item or group divider of the bar, from the list's content box (inside its padding). */
export type ItemBarCell = {
  left: number
  top: number
  width: number
  line: number
} & ItemBarCellKind

/** A line of the bar: cells `start` (inclusive) to `end` (exclusive). */
export interface ItemBarLine {
  start: number
  end: number
  top: number
}

/**
 * A group of a `row` bar (or the whole list without groups): cells `start` to `end`, its divider
 * the first of them unless `header` is false. Its box bounds the divider's sticking.
 */
export interface ItemBarRun {
  header: boolean
  start: number
  end: number
  left: number
  width: number
}

export interface ItemBarLayout {
  flow: ItemBarFlow
  cells: ItemBarCell[]
  lines: ItemBarLine[]
  /** `row` only. */
  runs: ItemBarRun[]
  /** The cell of each item, by item index. */
  itemCells: number[]
  itemCount: number
  linePx: number
  /** The content's size, without the list's padding. */
  width: number
  height: number
}

/**
 * The bar's cells: `groups` (null: one run of `count` items without dividers), items `itemPx` wide
 * on lines `linePx` high. `row` keeps one line; `wrap` breaks a line where the next item does not
 * fit `widthPx`. Wrapped with groups, each group starts a line with its divider in a gutter that
 * every line keeps, so the items stand in columns (SHB12). A closed group is its divider alone.
 */
export function itemBarLayout({
  count,
  groups = null,
  flow,
  itemPx,
  linePx,
  widthPx,
}: {
  count: number
  groups?: readonly ItemViewGroupLayout[] | null
  flow: ItemBarFlow
  itemPx: number
  linePx: number
  widthPx: number
}): ItemBarLayout {
  const { dividerPx, itemGapPx, lineGapPx } = ITEM_BAR
  const limit = flow === 'row' ? Number.POSITIVE_INFINITY : widthPx
  const cells: ItemBarCell[] = []
  const lines: ItemBarLine[] = []
  const runs: ItemBarRun[] = []
  const itemCells: number[] = []
  const gutter = flow === 'wrap' && groups ? dividerPx + itemGapPx : 0
  let x = 0
  let width = 0
  const fits = (px: number) => x === gutter || x + px <= limit
  const breakLine = () => {
    lines.push({ start: cells.length, end: cells.length, top: lines.length * (linePx + lineGapPx) })
    x = gutter
  }
  const place = (cell: { width: number } & ItemBarCellKind) => {
    if (!lines.length) breakLine()
    const line = lines[lines.length - 1]
    cells.push({ ...cell, left: x, top: line.top, line: lines.length - 1 })
    line.end = cells.length
    width = Math.max(width, x + cell.width)
    x += cell.width + itemGapPx
  }
  const run = (groupId: string | null, items: number) => {
    const start = cells.length
    let keptWithDivider = false
    if (groupId !== null) {
      if (gutter) {
        breakLine()
        x = 0
      }
      place({ kind: 'header', groupId, width: dividerPx })
      keptWithDivider = items > 0
    }
    for (let at = 0; at < items; at++) {
      if (!keptWithDivider && !fits(itemPx)) breakLine()
      keptWithDivider = false
      itemCells.push(cells.length)
      place({ kind: 'item', index: itemCells.length - 1, width: itemPx })
    }
    if (flow === 'row' && cells.length > start) {
      const left = cells[start].left
      const last = cells[cells.length - 1]
      runs.push({
        header: groupId !== null,
        start,
        end: cells.length,
        left,
        width: last.left + last.width - left,
      })
    }
  }
  if (!groups) run(null, Math.max(0, count))
  else for (const group of groups) run(group.id, group.open ? group.count : 0)
  return {
    flow,
    cells,
    lines,
    runs,
    itemCells,
    itemCount: itemCells.length,
    linePx,
    width,
    height: lines.length ? lines.length * (linePx + lineGapPx) - lineGapPx : 0,
  }
}

/**
 * The cells to render, `[start, end)`: those crossing the view along the flow (`scroll` and
 * `viewportPx` of the scrolling viewport, padding included) and `overscanPx` beyond each edge; a
 * wrapped bar renders whole lines.
 */
export function itemBarCellsInView(
  layout: ItemBarLayout,
  scroll: number,
  viewportPx: number,
  overscanPx: number,
): { start: number; end: number } {
  const { cells, lines, flow } = layout
  if (!cells.length) return { start: 0, end: 0 }
  const low = scroll - ITEM_BAR.padPx / 2 - overscanPx
  const high = low + Math.max(0, viewportPx) + 2 * overscanPx
  if (flow === 'wrap') {
    let first = lines.findIndex((line) => line.top + layout.linePx >= low)
    if (first < 0) first = lines.length - 1
    let last = first
    while (last + 1 < lines.length && lines[last + 1].top <= high) last++
    return { start: lines[first].start, end: lines[last].end }
  }
  let first = cells.findIndex((cell) => cell.left + cell.width >= low)
  if (first < 0) first = cells.length - 1
  let last = first
  while (last + 1 < cells.length && cells[last + 1].left <= high) last++
  return { start: first, end: last + 1 }
}

/**
 * The item a key moves to in the bar: left and right step along the items whatever the line, up
 * and down go to the nearest item of the next line that has one (lines can be shorter);
 * Home and End the first and last item. Null when the key leads nowhere (`row` has one line).
 */
export function itemBarKeyTarget(
  layout: ItemBarLayout,
  index: number,
  key: ItemViewKey,
): number | null {
  if (key !== 'ArrowUp' && key !== 'ArrowDown') {
    const { itemCount } = layout
    return itemViewKeyTarget({ lines: [], height: 0, itemCount }, index, key, true)
  }
  const from = layout.cells[layout.itemCells[index]]
  if (!from) return null
  const middle = from.left + from.width / 2
  const step = key === 'ArrowUp' ? -1 : 1
  for (let at = from.line + step; at >= 0 && at < layout.lines.length; at += step) {
    const line = layout.lines[at]
    let nearest: number | null = null
    let distance = Number.POSITIVE_INFINITY
    for (const cell of layout.cells.slice(line.start, line.end)) {
      if (cell.kind !== 'item') continue
      const gap = Math.abs(cell.left + cell.width / 2 - middle)
      if (gap < distance) {
        nearest = cell.index
        distance = gap
      }
    }
    if (nearest !== null) return nearest
  }
  return null
}

/**
 * The scroll along the flow that shows item `index` for a viewport at `scroll`: centred with
 * `center`, else the least move, clear of the padding and of a `row` bar's sticking divider.
 * `scroll` itself when it shows already. The browser limits it at the far end.
 */
export function itemBarScrollTarget(
  layout: ItemBarLayout,
  index: number,
  { scroll, viewportPx, center = false }: { scroll: number; viewportPx: number; center?: boolean },
): number {
  const cell = layout.cells[layout.itemCells[index]]
  if (!cell) return scroll
  const row = layout.flow === 'row'
  const pad = ITEM_BAR.padPx / 2
  const start = pad + (row ? cell.left : cell.top)
  const size = row ? cell.width : layout.linePx
  if (center) return Math.max(0, start - (viewportPx - size) / 2)
  const sticking = row && layout.runs.some((run) => run.header)
  const before = start - (sticking ? ITEM_BAR.dividerPx + ITEM_BAR.itemGapPx : pad)
  if (before < scroll) return Math.max(0, before)
  const after = start + size + pad - viewportPx
  return after > scroll ? after : scroll
}
