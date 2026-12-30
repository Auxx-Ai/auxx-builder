import {
  type FocusEvent,
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react'
import { flushSync } from 'react-dom'
import { ownerWindow } from '../../app-windows/owner'
import { cn } from '../lib/utils'
import { afterNextLayout, PostLayoutRead } from './post-layout-read'
import { knownScroller, ScrollerFollow } from './scroller-follow'

/**
 * Renders only the rows in view of a long list (PDF rendering performance plan: the Pages list of a
 * 200-page set mounted every row with its menus and thumbnail). The list's rows are of one height;
 * the rest of the list's height is held by two spacers (`data-tree-row-spacer`). The list scrolls
 * in its nearest scrolling ancestor.
 */
export interface TreeRowListVirtualize {
  /** The row height before one is measured, CSS px. */
  rowHeightPx: number
  /** Rows rendered beyond each edge of the view; default 10. */
  overscanRows?: number
  /** Fewer rows than this render in full; default 100. */
  minRows?: number
}

/** A list of `compact` `TreeRow`s without nested rows, all of one height. */
export const COMPACT_ROWS_VIRTUALIZE: TreeRowListVirtualize = { rowHeightPx: 28 }

/** The gap between two rows (`gap-px`), CSS px. */
const ROW_GAP_PX = 1
/** The view's height before the scrolling ancestor is measured, CSS px. */
const INITIAL_VIEWPORT_PX = 800

/** The rows a virtualized list renders: `[start, end)`. */
export interface RowWindow {
  start: number
  end: number
}

/**
 * The rows in view of a scroll: `scrollTop` and `viewportPx` of the scrolling ancestor, `bodyTopPx`
 * where the rows start in its content, rows of `rowHeightPx`. Moved here from the schedule table
 * view when it was removed.
 */
export function rowWindow(input: {
  rowCount: number
  rowHeightPx: number
  scrollTop: number
  viewportPx: number
  bodyTopPx: number
  overscanRows: number
}): RowWindow {
  const h = Math.max(1, input.rowHeightPx)
  const top = input.scrollTop - input.bodyTopPx
  const first = Math.floor(top / h) - input.overscanRows
  const last = Math.ceil((top + input.viewportPx) / h) + input.overscanRows
  const start = Math.min(input.rowCount, Math.max(0, first))
  return { start, end: Math.min(input.rowCount, Math.max(start, last)) }
}

/** A part of a virtualized list, top to bottom: a row, or a spacer in place of `count` rows. */
export type RowLayoutPart =
  | { kind: 'row'; index: number }
  | { kind: 'spacer'; key: string; count: number }

/**
 * What a virtualized list renders: the rows of `range`, the `kept` ones wherever they are (a row
 * being edited keeps its state while scrolled away), and spacers for the rows between.
 */
export function rowLayout(
  range: RowWindow,
  rowCount: number,
  kept: readonly number[] = [],
): RowLayoutPart[] {
  const outside = kept.filter(
    (index) => index >= 0 && index < rowCount && (index < range.start || index >= range.end),
  )
  const rows = [...new Set(outside)].sort((a, b) => a - b)
  const before = rows.filter((index) => index < range.start)
  const after = rows.filter((index) => index >= range.end)
  const ordered = [
    ...before,
    ...Array.from({ length: range.end - range.start }, (_, at) => range.start + at),
    ...after,
  ]
  const parts: RowLayoutPart[] = []
  let next = 0
  for (const index of ordered) {
    if (index > next)
      parts.push({
        kind: 'spacer',
        key: next === 0 ? 'spacer-before' : `spacer-${index}`,
        count: index - next,
      })
    parts.push({ kind: 'row', index })
    next = index + 1
  }
  if (next < rowCount) parts.push({ kind: 'spacer', key: 'spacer-after', count: rowCount - next })
  return parts
}

/**
 * A list's pitch from its rendered rows' heights: the middle one and the gap. Not the average: a
 * group's shorter header would count only while rendered, and the window of the new pitch can lose
 * it and ask for the old pitch again.
 */
export function rowPitch(heights: readonly number[]): number {
  const sorted = [...heights].sort((a, b) => a - b)
  return sorted[sorted.length >> 1] + ROW_GAP_PX
}

export function scrollerOf(element: HTMLElement): HTMLElement | null {
  for (let parent = element.parentElement; parent; parent = parent.parentElement) {
    const overflow = ownerWindow(parent).getComputedStyle(parent).overflowY
    if (overflow === 'auto' || overflow === 'scroll') return parent
  }
  return null
}

/**
 * Where the scroller goes to show the row at `index` of a virtualized list of rows `pitch` apart,
 * `listTop` down its content; the same `scrollTop` when the row is whole in view.
 */
export function scrollTopToRevealRow(input: {
  listTop: number
  index: number
  pitch: number
  scrollTop: number
  clientHeight: number
}): number {
  const { listTop, index, pitch, scrollTop, clientHeight } = input
  const top = listTop + index * pitch
  if (top < scrollTop) return top
  if (top + pitch > scrollTop + clientHeight) return top + pitch - clientHeight
  return scrollTop
}

/**
 * Scrolls a virtualized list so that the row at `index` is rendered and in view; false when the
 * list is not virtualized (its rows are all rendered: scroll the row itself).
 */
export function revealTreeRow(list: HTMLElement, index: number): boolean {
  const pitch = Number(list.dataset.treeRowPitch)
  const known = knownScroller(list)
  const scroller = known === undefined ? scrollerOf(list) : known
  if (!(pitch > 0) || !scroller) return false
  const listTop =
    list.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop
  const next = scrollTopToRevealRow({
    listTop,
    index,
    pitch,
    scrollTop: scroller.scrollTop,
    clientHeight: scroller.clientHeight,
  })
  if (next !== scroller.scrollTop) scroller.scrollTop = next
  return true
}

/**
 * Scrolls a rendered row into view in its nearest scrolling ancestor only (`scrollIntoView` would
 * also scroll every ancestor: a split sidebar section scrolls, the sidebar does not).
 */
export function scrollRowIntoScroller(row: HTMLElement): void {
  const scroller = scrollerOf(row)
  if (!scroller) return
  const box = row.getBoundingClientRect()
  const view = scroller.getBoundingClientRect()
  if (box.top < view.top) scroller.scrollTop += box.top - view.top
  else if (box.bottom > view.bottom)
    scroller.scrollTop += Math.min(box.bottom - view.bottom, box.top - view.top)
}

export function TreeRowList<T>({
  items,
  renderRow,
  getKey,
  className,
  virtualize,
  keepRendered,
  data,
}: {
  items: T[]
  renderRow: (item: T, index: number) => ReactNode
  getKey: (item: T, index: number) => string
  className?: string
  /** Render only the rows in view; absent: every row. */
  virtualize?: TreeRowListVirtualize
  /**
   * Rows that stay rendered out of view while virtualized: one holding a person's work, such as an
   * inline rename or an open popover. A row holding the focus stays without being named here.
   */
  keepRendered?: (item: T) => boolean
  /** The list element's `data-` attributes. */
  data?: Readonly<Record<`data-${string}`, string>>
}) {
  const listRef = useRef<HTMLDivElement>(null)
  // The row the focus is in, read by the next render a scroll makes: following it renders nothing.
  const focusedKey = useRef<string | null>(null)
  const virtual = !!virtualize && items.length >= (virtualize.minRows ?? 100)
  /** Height of a row with its gap, CSS px. */
  const [pitch, setPitch] = useState((virtualize?.rowHeightPx ?? 0) + ROW_GAP_PX)
  const [scroll, setScroll] = useState({
    scrollTop: 0,
    viewportPx: INITIAL_VIEWPORT_PX,
    bodyTopPx: 0,
  })
  const range = virtual
    ? rowWindow({
        rowCount: items.length,
        rowHeightPx: pitch,
        overscanRows: virtualize?.overscanRows ?? 10,
        ...scroll,
      })
    : { start: 0, end: items.length }

  // The rendered rows size the spacers, at most once a scroll: a new pitch renders other rows, and
  // this runs after every render, so rows that keep disagreeing would never settle. Read after the
  // browser's layout (`PostLayoutRead`, anchored at the scroller), never forcing it in the commit.
  const measuredAt = useRef('')
  const measureInput = useRef({ virtual, scroll, itemCount: items.length, pitch, virtualize })
  // The scroller is found, and the scroll first read, after the browser's layout too
  // (`ScrollerFollow`): a style read in the mount commit forced the whole new page's style.
  const [{ pitchRead, follow, requestPitch }] = useState(() => {
    const win = () => ownerWindow(listRef.current)
    const createObserver =
      typeof ResizeObserver === 'undefined'
        ? null
        : (callback: () => void) => new (win().ResizeObserver)(callback)
    const measurePitch = (afterLayout: boolean) => {
      const { virtual, scroll, itemCount, pitch, virtualize } = measureInput.current
      if (!virtual) return
      const rendered = listRef.current?.querySelectorAll<HTMLElement>(
        ':scope > [data-tree-row-slot]',
      )
      if (!rendered?.length) return
      const measured = rowPitch([...rendered].map((row) => row.getBoundingClientRect().height))
      const at = [...Object.values(scroll), itemCount, virtualize?.rowHeightPx].join()
      if (measured <= ROW_GAP_PX || Math.abs(measured - pitch) <= 0.5 || measuredAt.current === at)
        return
      measuredAt.current = at
      if (afterLayout) pitchRead.write(() => flushSync(() => setPitch(measured)))
      else setPitch(measured)
    }
    const pitchRead = new PostLayoutRead(measurePitch, createObserver)
    // Once per change of what the rows' heights depend on, never per render.
    const requestPitch = (anchor: Element | null) => {
      const { virtual, scroll, itemCount, pitch, virtualize } = measureInput.current
      if (!virtual) return
      const key = [...Object.values(scroll), itemCount, virtualize?.rowHeightPx, pitch].join()
      pitchRead.request(anchor, key)
    }
    const follow = new ScrollerFollow({
      afterLayout: afterNextLayout,
      createObserver,
      findScroller: scrollerOf,
      observeChildren: true,
      // Only a changed read; the first renders in the frame being laid out, with the others due.
      onRead: (next) =>
        setScroll((last) =>
          last.scrollTop === next.scrollTop &&
          last.viewportPx === next.viewportPx &&
          last.bodyTopPx === next.bodyTopPx
            ? last
            : next,
        ),
      onLocated: () => requestPitch(follow.located),
      requestFrame: (callback) => win().requestAnimationFrame(callback),
      cancelFrame: (frame) => win().cancelAnimationFrame(frame),
    })
    return { pitchRead, follow, requestPitch }
  })
  useLayoutEffect(() => {
    measureInput.current = { virtual, scroll, itemCount: items.length, pitch, virtualize }
    const list = listRef.current
    if (!virtual || !list) {
      follow.detach()
      return
    }
    follow.attach(list)
    // Until the scroller is found (after the first layout), the first window stands: the rows from
    // the top, for `INITIAL_VIEWPORT_PX`.
    if (follow.settled) requestPitch(follow.located)
  })
  // A change above it in the same render moves the list too.
  useEffect(() => follow.readSoon())
  useEffect(
    () => () => {
      pitchRead.dispose()
      follow.detach()
    },
    [pitchRead, follow],
  )

  const slotFocus = (key: string) =>
    virtualize && {
      onFocus: () => {
        focusedKey.current = key
      },
      onBlur: (event: FocusEvent<HTMLDivElement>) => {
        // A focus still inside: it moved within the row, or the window lost it and will give it back.
        if (!event.currentTarget.contains(event.currentTarget.ownerDocument.activeElement))
          focusedKey.current = null
      },
    }

  if (!virtual)
    return (
      <div className={cn('flex flex-col gap-px', className)} {...data}>
        {/* The same element as a virtualized list's slot, so that crossing the count keeps the rows. */}
        {items.map((item, index) => {
          const key = getKey(item, index)
          return (
            <div key={key} className="contents" data-tree-row-slot {...slotFocus(key)}>
              {renderRow(item, index)}
            </div>
          )
        })}
      </div>
    )
  // One pass without an array per row; the keys are read only while a row holds the focus.
  const kept: number[] = []
  const focused = focusedKey.current
  if (keepRendered || focused !== null)
    for (let index = 0; index < items.length; index++)
      if (
        keepRendered?.(items[index]) ||
        (focused !== null && getKey(items[index], index) === focused)
      )
        kept.push(index)
  return (
    <div
      ref={listRef}
      className={cn('flex flex-col gap-px', className)}
      data-tree-row-pitch={pitch}
      data-tree-row-start={range.start}
      {...data}
    >
      {rowLayout(range, items.length, kept).map((part) => {
        // A spacer and the gap after or before it take the place of `count` rows.
        if (part.kind === 'spacer')
          return (
            <div
              key={part.key}
              aria-hidden
              data-tree-row-spacer
              className="shrink-0"
              style={{ height: part.count * pitch - ROW_GAP_PX }}
            />
          )
        const item = items[part.index]
        const key = getKey(item, part.index)
        return (
          <div key={key} data-tree-row-slot {...slotFocus(key)}>
            {renderRow(item, part.index)}
          </div>
        )
      })}
    </div>
  )
}
