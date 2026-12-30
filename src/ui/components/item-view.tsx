/**
 * One view of a section's items in three modes (item views plan): **Compact list** (text rows),
 * **List** (rows with a picture) and **Icons** (a grid of `ItemTile`s, the caption under the
 * picture), at three sizes. Used by the PDF Pages section and the Tool Chest.
 *
 * The view owns the layout: which items render (only those in view, in lines of one pitch), the
 * columns from its own width (Icons with room for fewer than two columns shows as List), the
 * arrow keys (four ways in Icons, up and down in the lists; Home and End) and revealing an item by
 * its line. The section owns the data, the selection, the menus, rename and drag, and draws each
 * item in `renderItem` for the mode in `context.mode`: a `TreeRow` in the lists, an `ItemTile` in
 * Icons (the picture fitted in a `context.boxPx` box, badges in its corners).
 *
 * API:
 *
 * - `items` (flat) or `groups` (`{ id, items, open }[]`: a header line per group, then its items
 *   when open; `renderGroupHeader(group, context)` draws the header, full width in every mode, a
 *   compact row's height in Icons). Item indexes count the shown items in order.
 * - `getId(item)`: a stable id (`data-item-view-item` on each item's slot).
 * - `mode`, `size`: the chosen view (`ItemViewChoice`, saved by the section).
 * - `renderItem(item, { index, mode, size, boxPx })`: `mode` is the mode drawn (`icons` may be
 *   drawn as `list`).
 * - `listVirtualize`: the lists render only their rows in view (`TreeRowList`); Icons always
 *   renders the lines in view when it holds `gridMinItems` items or more (default 60).
 * - `onKeyMove(id, event)`: an arrow key, Home or End moved to item `id` (already focused);
 *   select it there. Keys with Alt, ⌘ or Ctrl are left to the section (moving items).
 * - `handleRef`: `reveal(id)` scrolls an item into view in the nearest scrolling ancestor only,
 *   `focus(id)` reveals and focuses it (its `[data-item-view-focus]` element, else its pressed
 *   button). Both work for items not rendered yet.
 *
 * Drag (`useListDrag` with `layout: 'auto'`): put `data-list-drag-row` inside each item; tiles
 * standing side by side make it a grid drag with a vertical insertion line.
 *
 * `barFlow` is the sheet bar's layout, in `ItemBarView` below; without it nothing of this changes.
 * Every mode then stands items of one width side by side (`itemBarLayout`), `row` on one line
 * scrolling sideways, `wrap` in lines scrolling down, and always renders only what is in view, at
 * any count (`listVirtualize` and `gridMinItems` do not apply). The view scrolls in its own
 * `ScrollArea` with a thin scrollbar, so give it a height (it fills its parent).
 * `renderGroupHeader` draws the inside of a slim divider (`ITEM_BAR.dividerPx` wide, a line high;
 * `context.barFlow` is set), which sticks to the left edge in `row`. `ItemTile` takes its landscape
 * box and one-line caption from `ItemTileBar`; a row's picture sizes itself to
 * `context.boxHeightPx`, and a row fits `itemBarLinePitch`. `useListDrag` works as above: its
 * `data-list-drag-row`s stand side by side, in the viewport the handle's `scroller()` returns.
 */
import {
  Fragment,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
  type Ref,
  useCallback,
  useImperativeHandle,
  useLayoutEffect,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { ownerWindow } from '../../app-windows/owner'
import { cn } from '../lib/utils'
import { ItemTileBar, type ItemTileBarMeasures } from './item-tile'
import {
  effectiveItemViewMode,
  ITEM_BAR,
  ITEM_TILE,
  type ItemBarFlow,
  type ItemBarLayout,
  type ItemViewKey,
  type ItemViewLayout,
  type ItemViewMode,
  type ItemViewSize,
  itemBarBoxHeight,
  itemBarCaptionHeight,
  itemBarCellsInView,
  itemBarItemWidth,
  itemBarKeyTarget,
  itemBarLayout,
  itemBarLinePitch,
  itemBarScrollTarget,
  itemTileHeight,
  itemViewColumns,
  itemViewKeyTarget,
  itemViewLayout,
  lineOfItem,
  linesInView,
} from './item-view-model'
import { afterNextLayout, FirstLayoutGate } from './post-layout-read'
import { ScrollArea } from './scroll-area'
import { ScrollerFollow } from './scroller-follow'
import {
  revealTreeRow,
  scrollRowIntoScroller,
  TreeRowList,
  type TreeRowListVirtualize,
} from './tree-row-list'

export interface ItemViewGroup<T> {
  id: string
  items: readonly T[]
  open: boolean
}

export interface ItemViewRenderContext {
  /** The item's index among the shown items. */
  index: number
  /** The mode drawn. */
  mode: ItemViewMode
  size: ItemViewSize
  /** Icons: the picture box's edge, CSS px; its width in a bar. */
  boxPx: number
  /** The picture box's height, CSS px: `boxPx`, or landscape in a bar (SHB13). */
  boxHeightPx: number
  /** The bar's flow; undefined in the sidebar. */
  barFlow?: ItemBarFlow
}

export interface ItemViewHandle {
  reveal: (id: string) => void
  focus: (id: string) => void
  /** Scrolls item `id` to the middle of a bar's list; elsewhere as `reveal`. */
  center: (id: string) => void
  /** The element that scrolls the list, in a bar the `ScrollArea`'s viewport. */
  scroller: () => HTMLElement | null
}

export interface ItemViewProps<T> {
  items?: readonly T[]
  groups?: readonly ItemViewGroup<T>[]
  getId: (item: T) => string
  mode: ItemViewMode
  size: ItemViewSize
  renderItem: (item: T, context: ItemViewRenderContext) => ReactNode
  renderGroupHeader?: (
    group: ItemViewGroup<T>,
    context: { mode: ItemViewMode; barFlow?: ItemBarFlow },
  ) => ReactNode
  listVirtualize?: TreeRowListVirtualize
  gridMinItems?: number
  onKeyMove?: (id: string, event: ReactKeyboardEvent) => void
  handleRef?: Ref<ItemViewHandle>
  /** The sheet bar's layout, in this flow; absent: the sidebar's. */
  barFlow?: ItemBarFlow
  /** A bar's item that stays rendered out of view: it holds an open field. */
  keepRendered?: string | null
  className?: string
}

const KEYS: ReadonlySet<string> = new Set([
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'Home',
  'End',
])
/** The view's width before it is measured, CSS px (the sidebar's default less its padding). */
const INITIAL_WIDTH_PX = 220
const INITIAL_VIEWPORT_PX = 800
const GRID_OVERSCAN_LINES = 3
/** The bar renders this far beyond each edge of the view, CSS px. */
const BAR_OVERSCAN_PX = 240
/**
 * The bar's scrollbar (SHB16), an overlay. Flush with the edge its 6 px stay within the list's
 * padding and the tile's (4 + 2), so it never covers a one-line bar's captions; without
 * `ScrollArea`'s wider hit area, which would take presses from them even while it is unseen.
 */
const BAR_SCROLLBAR: Readonly<Record<ItemBarFlow, string>> = Object.freeze({
  row: 'h-1.5 mb-0 before:hidden',
  wrap: 'w-1.5 mr-0 before:hidden',
})
/** A grouped `row` bar's scrollbar starts past the divider: `ITEM_BAR.dividerPx` and a gap. */
const BAR_SCROLLBAR_PAST_DIVIDER = 'ml-[22px]'
/** A list or compact row fills its bar line, however tall it is in the sidebar (`min-h-7`). */
const BAR_ROW_SLOT = "overflow-hidden [&_[class*='group/tree-row']]:min-h-0"

function scrollerOf(element: HTMLElement): HTMLElement | null {
  for (let parent = element.parentElement; parent; parent = parent.parentElement) {
    const overflow = ownerWindow(parent).getComputedStyle(parent).overflowY
    if (overflow === 'auto' || overflow === 'scroll') return parent
  }
  return null
}

type Entry<T> =
  | { kind: 'item'; item: T; index: number }
  | { kind: 'header'; group: ItemViewGroup<T> }

const slotIn = (root: HTMLElement | null, id: string) =>
  [...(root?.querySelectorAll<HTMLElement>('[data-item-view-item]') ?? [])].find(
    (element) => element.dataset.itemViewItem === id,
  ) ?? null

const focusIn = (slot: HTMLElement) =>
  (
    slot.querySelector<HTMLElement>('[data-item-view-focus]') ??
    slot.querySelector<HTMLElement>('button[aria-pressed]') ??
    slot.querySelector<HTMLElement>('button')
  )?.focus({ preventScroll: true })

/** The index in `ids` of the item an arrow key, Home or End was pressed on, else -1. */
function keyedIndex(event: ReactKeyboardEvent, ids: readonly string[]): number {
  if (!KEYS.has(event.key) || event.altKey || event.metaKey || event.ctrlKey) return -1
  const target = event.target as Element
  if (target.closest('input, textarea, [contenteditable="true"], [role="menu"]')) return -1
  const slot = target.closest<HTMLElement>('[data-item-view-item]')
  return slot ? ids.indexOf(slot.dataset.itemViewItem ?? '') : -1
}

export function ItemView<T>({ barFlow, ...props }: ItemViewProps<T>) {
  return barFlow ? <ItemBarView {...props} barFlow={barFlow} /> : <ItemListView {...props} />
}

function ItemListView<T>({
  items,
  groups,
  getId,
  mode,
  size,
  renderItem,
  renderGroupHeader,
  listVirtualize,
  gridMinItems = 60,
  onKeyMove,
  handleRef,
  className,
}: Omit<ItemViewProps<T>, 'barFlow'>) {
  const rootRef = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(INITIAL_WIDTH_PX)
  // The width is first read after the browser's layout and rendered in that frame: read in
  // the mount commit, it forced the layout of everything just mounted.
  const [firstLayout] = useState(() => new FirstLayoutGate(afterNextLayout))
  const widthSet = useRef(INITIAL_WIDTH_PX)
  useLayoutEffect(() => {
    const root = rootRef.current
    if (!root) return
    // An unchanged width renders nothing.
    const read = () => {
      const measured = root.clientWidth
      if (measured <= 0 || measured === widthSet.current) return
      widthSet.current = measured
      setWidth(measured)
    }
    // Its state renders in the frame, with the other reads due then (`afterNextLayout`).
    firstLayout.start(root, read)
    if (typeof ResizeObserver === 'undefined') return () => firstLayout.stop()
    const observer = new (ownerWindow(root).ResizeObserver)(() => {
      if (firstLayout.open) read()
    })
    observer.observe(root)
    return () => {
      firstLayout.stop()
      observer.disconnect()
    }
  }, [firstLayout])
  const columns = itemViewColumns(width, size)
  const drawn = effectiveItemViewMode(mode, columns)
  const grid = drawn === 'icons'

  /** The shown items in order and the entries (headers and items) of the lists. */
  const { shown, entries } = useMemo(() => {
    const shownItems: T[] = []
    const all: Entry<T>[] = []
    if (groups)
      for (const group of groups) {
        all.push({ kind: 'header', group })
        if (group.open)
          for (const item of group.items) {
            all.push({ kind: 'item', item, index: shownItems.length })
            shownItems.push(item)
          }
      }
    else
      for (const item of items ?? []) {
        all.push({ kind: 'item', item, index: shownItems.length })
        shownItems.push(item)
      }
    return { shown: shownItems, entries: all }
  }, [items, groups])
  const ids = useMemo(() => shown.map(getId), [shown, getId])

  const linePx = itemTileHeight(size)
  const layout: ItemViewLayout = useMemo(
    () =>
      itemViewLayout({
        count: shown.length,
        groups: groups
          ? groups.map((group) => ({ id: group.id, count: group.items.length, open: group.open }))
          : null,
        columns: grid ? columns : 1,
        linePx,
      }),
    [shown.length, groups, grid, columns, linePx],
  )
  const gridRef = useRef<HTMLDivElement>(null)
  const virtualGrid = grid && shown.length >= gridMinItems
  const [scroll, setScroll] = useState({ top: 0, viewportPx: INITIAL_VIEWPORT_PX })
  // The scroller is found and first read after the browser's layout (`ScrollerFollow`).
  const [gridFollow] = useState(() => {
    const win = () => ownerWindow(gridRef.current)
    return new ScrollerFollow({
      afterLayout: afterNextLayout,
      createObserver:
        typeof ResizeObserver === 'undefined'
          ? null
          : (callback) => new (win().ResizeObserver)(callback),
      findScroller: scrollerOf,
      // Only a changed read; the first renders in the frame being laid out.
      onRead: (read) => {
        const top = read.scrollTop - read.bodyTopPx
        setScroll((last) =>
          last.top === top && last.viewportPx === read.viewportPx
            ? last
            : { top, viewportPx: read.viewportPx },
        )
      },
      requestFrame: (callback) => win().requestAnimationFrame(callback),
      cancelFrame: (frame) => win().cancelAnimationFrame(frame),
    })
  })
  useLayoutEffect(() => {
    const body = gridRef.current
    if (virtualGrid && body) gridFollow.attach(body)
    else gridFollow.detach()
  })
  useEffect(() => () => gridFollow.detach(), [gridFollow])
  const range = virtualGrid
    ? linesInView(layout, scroll.top, scroll.viewportPx, GRID_OVERSCAN_LINES)
    : { start: 0, end: layout.lines.length }

  const slotOf = (id: string) => slotIn(rootRef.current, id)
  /** Scrolls item `index` into view when it is not rendered; true when it scrolled. */
  const scrollToIndex = (index: number): boolean => {
    const root = rootRef.current
    if (!root || index < 0) return false
    if (grid) {
      const body = gridRef.current
      const scroller = body && scrollerOf(body)
      const line = layout.lines[lineOfItem(layout, index)]
      if (!body || !scroller || !line) return false
      const bodyTop =
        body.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop
      const top = bodyTop + line.top
      if (top < scroller.scrollTop) scroller.scrollTop = top
      else if (top + line.height > scroller.scrollTop + scroller.clientHeight)
        scroller.scrollTop = top + line.height - scroller.clientHeight
      return true
    }
    const list = root.querySelector<HTMLElement>('[data-tree-row-pitch]')
    const flat = entries.findIndex((entry) => entry.kind === 'item' && entry.index === index)
    return !!list && flat >= 0 && revealTreeRow(list, flat)
  }
  const reveal = (id: string, focus: boolean) => {
    const slot = slotOf(id)
    if (slot) {
      scrollRowIntoScroller(slot)
      if (focus) focusIn(slot)
      return
    }
    if (!scrollToIndex(ids.indexOf(id))) return
    // Rendered after the scroll is read (a frame) and the rows render (another).
    const win = ownerWindow(rootRef.current)
    win.requestAnimationFrame(() =>
      win.requestAnimationFrame(() => {
        const rendered = slotOf(id)
        if (!rendered) return
        scrollRowIntoScroller(rendered)
        if (focus) focusIn(rendered)
      }),
    )
  }
  const revealRef = useRef(reveal)
  revealRef.current = reveal
  useImperativeHandle(
    handleRef,
    () => ({
      reveal: (id) => revealRef.current(id, false),
      focus: (id) => revealRef.current(id, true),
      center: (id) => revealRef.current(id, false),
      scroller: () => (rootRef.current ? scrollerOf(rootRef.current) : null),
    }),
    [],
  )

  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const index = keyedIndex(event, ids)
    if (index < 0) return
    const next = itemViewKeyTarget(layout, index, event.key as ItemViewKey, grid)
    if (next === null) return
    event.preventDefault()
    event.stopPropagation()
    const id = ids[next]
    reveal(id, true)
    onKeyMove?.(id, event)
  }

  const context = (index: number): ItemViewRenderContext => ({
    index,
    mode: drawn,
    size,
    boxPx: ITEM_TILE.boxPx[size],
    boxHeightPx: ITEM_TILE.boxPx[size],
  })
  const slot = (item: T, index: number) => (
    <div key={getId(item)} data-item-view-item={getId(item)} className="min-w-0">
      {renderItem(item, context(index))}
    </div>
  )

  let body: ReactNode
  if (!grid) {
    body = (
      <TreeRowList
        items={entries}
        getKey={(entry) =>
          entry.kind === 'item' ? `item:${getId(entry.item)}` : `group:${entry.group.id}`
        }
        virtualize={listVirtualize}
        renderRow={(entry) =>
          entry.kind === 'item' ? (
            slot(entry.item, entry.index)
          ) : (
            <Fragment>{renderGroupHeader?.(entry.group, { mode: drawn })}</Fragment>
          )
        }
      />
    )
  } else {
    const groupOf = new Map(groups?.map((group) => [group.id, group]) ?? [])
    body = (
      <div
        ref={gridRef}
        className="relative"
        data-item-view-grid
        data-item-view-columns={columns}
        style={{ height: layout.height }}
      >
        {layout.lines.slice(range.start, range.end).map((line) => {
          if (line.kind === 'header') {
            const group = groupOf.get(line.groupId)
            return (
              <div
                key={`group:${line.groupId}`}
                className="absolute inset-x-0"
                style={{ top: line.top, height: line.height }}
              >
                {group && renderGroupHeader?.(group, { mode: drawn })}
              </div>
            )
          }
          return (
            <div
              key={`line:${line.start}`}
              className="absolute inset-x-0 grid"
              style={{
                top: line.top,
                height: line.height,
                gap: ITEM_TILE.gapPx,
                gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`,
              }}
            >
              {shown.slice(line.start, line.end).map((item, at) => slot(item, line.start + at))}
            </div>
          )
        })}
      </div>
    )
  }
  return (
    <div
      ref={rootRef}
      className={cn('min-w-0', className)}
      data-item-view={drawn}
      data-item-view-size={size}
      onKeyDown={onKeyDown}
    >
      {body}
    </div>
  )
}

/**
 * The sheet bar's layout (SHB9 to SHB13, SHB16). Items and dividers are placed by `itemBarLayout`
 * and only those in view render, in the order of `ids` for `useListDrag`. In `row` each group is a
 * box of its own, so its divider sticks to the left edge until the next group's pushes it away.
 */
function ItemBarView<T>({
  items,
  groups,
  getId,
  mode,
  size,
  renderItem,
  renderGroupHeader,
  onKeyMove,
  handleRef,
  barFlow,
  keepRendered,
  className,
}: ItemViewProps<T> & { barFlow: ItemBarFlow }) {
  const row = barFlow === 'row'
  const viewportRef = useRef<HTMLDivElement>(null)
  const layoutRef = useRef<ItemBarLayout | null>(null)
  // Measured before the first paint; until then only the overscan renders. `scroll` is where the
  // cells in view were last worked out: it moves only when they change, so a scroll within them
  // renders nothing. The viewport has the live position.
  const [view, setView] = useState({ scroll: 0, viewportPx: 0, widthPx: INITIAL_VIEWPORT_PX })
  const read = useCallback(() => {
    const viewport = viewportRef.current
    if (!viewport) return
    const scroll = row ? viewport.scrollLeft : viewport.scrollTop
    const viewportPx = row ? viewport.clientWidth : viewport.clientHeight
    const widthPx = viewport.clientWidth
    setView((last) => {
      if (last.viewportPx !== viewportPx || last.widthPx !== widthPx)
        return { scroll, viewportPx, widthPx }
      const layout = layoutRef.current
      if (last.scroll === scroll) return last
      if (!layout) return { ...last, scroll }
      const before = itemBarCellsInView(layout, last.scroll, viewportPx, BAR_OVERSCAN_PX)
      const after = itemBarCellsInView(layout, scroll, viewportPx, BAR_OVERSCAN_PX)
      return before.start === after.start && before.end === after.end ? last : { ...last, scroll }
    })
  }, [row])
  useLayoutEffect(() => {
    const viewport = viewportRef.current
    if (!viewport) return
    const win = ownerWindow(viewport)
    let frame = 0
    const schedule = () => {
      if (!frame)
        frame = win.requestAnimationFrame(() => {
          frame = 0
          read()
        })
    }
    read()
    viewport.addEventListener('scroll', schedule, { passive: true })
    const observer = typeof ResizeObserver === 'undefined' ? null : new win.ResizeObserver(read)
    observer?.observe(viewport)
    return () => {
      viewport.removeEventListener('scroll', schedule)
      observer?.disconnect()
      if (frame) win.cancelAnimationFrame(frame)
    }
  }, [read])

  const shown = useMemo(
    () => (groups ? groups.flatMap((group) => (group.open ? group.items : [])) : (items ?? [])),
    [items, groups],
  )
  const ids = useMemo(() => shown.map(getId), [shown, getId])
  const linePx = itemBarLinePitch(mode, size)
  const itemPx = itemBarItemWidth(mode, size)
  const layout = useMemo(
    () =>
      itemBarLayout({
        count: shown.length,
        groups: groups
          ? groups.map((group) => ({ id: group.id, count: group.items.length, open: group.open }))
          : null,
        flow: barFlow,
        itemPx,
        linePx,
        widthPx: view.widthPx - ITEM_BAR.padPx,
      }),
    [shown.length, groups, barFlow, itemPx, linePx, view.widthPx],
  )
  layoutRef.current = layout
  // New cells: the live position may have others in view than the one `view` kept.
  useLayoutEffect(read, [layout, read])
  const range = itemBarCellsInView(layout, view.scroll, view.viewportPx, BAR_OVERSCAN_PX)
  // Rendered beside the cells in view, in the same list of children, so it is never mounted again.
  const keptIndex = keepRendered ? ids.indexOf(keepRendered) : -1
  const keptCell = keptIndex >= 0 ? (layout.itemCells[keptIndex] ?? -1) : -1
  const kept = keptCell >= range.start && keptCell < range.end ? -1 : keptCell
  const boxHeightPx = itemBarBoxHeight(size)
  const tile = useMemo<ItemTileBarMeasures>(
    () => ({
      boxHeightPx: itemBarBoxHeight(size),
      padPx: ITEM_BAR.tilePadPx,
      captionPx: itemBarCaptionHeight(size),
    }),
    [size],
  )

  const rootRef = useRef<HTMLDivElement>(null)
  const reveal = (id: string, { center = false, focus = false }) => {
    const viewport = viewportRef.current
    const index = ids.indexOf(id)
    if (!viewport || index < 0) return
    const scroll = itemBarScrollTarget(layout, index, {
      scroll: row ? viewport.scrollLeft : viewport.scrollTop,
      viewportPx: row ? viewport.clientWidth : viewport.clientHeight,
      center,
    })
    if (row) viewport.scrollLeft = scroll
    else viewport.scrollTop = scroll
    if (!focus) return
    const slot = slotIn(rootRef.current, id)
    if (slot) {
      focusIn(slot)
      return
    }
    // Rendered after the scroll is read (a frame) and the items render (another).
    const win = ownerWindow(viewport)
    win.requestAnimationFrame(() =>
      win.requestAnimationFrame(() => {
        const rendered = slotIn(rootRef.current, id)
        if (rendered) focusIn(rendered)
      }),
    )
  }
  const revealRef = useRef(reveal)
  revealRef.current = reveal
  useImperativeHandle(
    handleRef,
    () => ({
      reveal: (id) => revealRef.current(id, {}),
      focus: (id) => revealRef.current(id, { focus: true }),
      center: (id) => revealRef.current(id, { center: true }),
      scroller: () => viewportRef.current,
    }),
    [],
  )

  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const index = keyedIndex(event, ids)
    if (index < 0) return
    const next = itemBarKeyTarget(layout, index, event.key as ItemViewKey)
    if (next === null) return
    event.preventDefault()
    event.stopPropagation()
    const id = ids[next]
    reveal(id, { focus: true })
    onKeyMove?.(id, event)
  }

  const divider = (groupId: string, placed: { left: number; top: number } | null) => {
    const group = groups?.find((candidate) => candidate.id === groupId)
    return (
      <div
        key={`group:${groupId}`}
        data-item-view-divider={groupId}
        className={cn(
          'z-10 flex flex-col items-center justify-center bg-background',
          placed ? 'absolute' : 'sticky left-0',
          row && groupId !== groups?.[0]?.id && 'border-l border-border',
        )}
        style={{ ...placed, width: ITEM_BAR.dividerPx, height: linePx }}
      >
        {group && renderGroupHeader?.(group, { mode, barFlow })}
      </div>
    )
  }
  const slot = (index: number, left: number, top: number) => {
    const item = shown[index]
    const id = getId(item)
    return (
      <div
        key={id}
        data-item-view-item={id}
        className={cn('absolute z-0 min-w-0', mode !== 'icons' && BAR_ROW_SLOT)}
        style={{ left, top, width: itemPx, height: linePx }}
      >
        {renderItem(item, {
          index,
          mode,
          size,
          boxPx: ITEM_TILE.boxPx[size],
          boxHeightPx,
          barFlow,
        })}
      </div>
    )
  }
  const pad = ITEM_BAR.padPx / 2
  const cellsOf = (
    start: number,
    end: number,
    offsetLeft: number,
    offsetTop: number,
    also: number,
  ) =>
    [...layout.cells.slice(start, end), ...(also >= 0 ? [layout.cells[also]] : [])].map((cell) =>
      cell.kind === 'header'
        ? divider(cell.groupId, { left: cell.left + offsetLeft, top: cell.top + offsetTop })
        : slot(cell.index, cell.left + offsetLeft, cell.top + offsetTop),
    )
  const body = row
    ? layout.runs
        .filter(
          (run) =>
            (run.start < range.end && run.end > range.start) ||
            (kept >= run.start && kept < run.end),
        )
        .map((run) => {
          const header = layout.cells[run.start]
          const from = Math.max(range.start, run.start + (run.header ? 1 : 0))
          return (
            <div
              key={run.header && header.kind === 'header' ? `run:${header.groupId}` : 'run'}
              className="absolute"
              style={{ left: pad + run.left, top: pad, width: run.width, height: linePx }}
            >
              {run.header && header.kind === 'header' && divider(header.groupId, null)}
              {cellsOf(
                from,
                Math.min(range.end, run.end),
                -run.left,
                0,
                kept >= run.start && kept < run.end ? kept : -1,
              )}
            </div>
          )
        })
    : cellsOf(range.start, range.end, pad, pad, kept)

  return (
    <div
      ref={rootRef}
      className={cn('h-full min-h-0 min-w-0', className)}
      data-item-view={mode}
      data-item-view-size={size}
      data-item-view-flow={barFlow}
      onKeyDown={onKeyDown}
    >
      <ScrollArea
        orientation={row ? 'horizontal' : 'vertical'}
        noFade
        viewportRef={viewportRef}
        // Clear of a `row` bar's sticking divider (SHB16).
        scrollbarClassName={cn(BAR_SCROLLBAR[barFlow], row && groups && BAR_SCROLLBAR_PAST_DIVIDER)}
        className="size-full"
      >
        <ItemTileBar.Provider value={tile}>
          <div
            className="relative shrink-0"
            style={{
              width: row ? layout.width + ITEM_BAR.padPx : '100%',
              height: layout.height + ITEM_BAR.padPx,
            }}
          >
            {body}
          </div>
        </ItemTileBar.Provider>
      </ScrollArea>
    </div>
  )
}
