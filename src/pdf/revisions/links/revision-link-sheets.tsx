/**
 * The Revision links dialog's scroll of pairs, virtualized: only the pairs in view and a few around
 * them are mounted, in normal flow between two paddings, so a pair's sticky line, `snap-start` and
 * `100cqh` work as before. The virtualizer lives here rather than in the dialog, so that scrolling
 * renders the list alone.
 *
 * The pair at the top of the scroll is the selected one; a scroll the dialog asked for
 * (`wantScroll`: opening, a key, a fix, Per view, a collapse) brings the selected pair there and
 * does not select by position on its way.
 */
import { useVirtualizer, type Virtualizer } from '@tanstack/react-virtual'
import {
  type ReactNode,
  type RefObject,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react'
import { nearestStartIndex, revisionLinkRowKey } from './dialog-model'
import type { RevisionLinkRow } from './rows'

/** Pairs kept mounted past each end of the view. */
const OVERSCAN = 3
/** A collapsed pair's line before it is measured, px. */
const COLLAPSED_ESTIMATE_PX = 40
/** `min-h-44`, an expanded pair's least height, px. */
const EXPANDED_MIN_PX = 176
/** How far the scroll may be from a pair's top and still count as there (snapping, rounding), px. */
const AT_TOP_SLACK_PX = 1.5

/**
 * An element's exact height: the virtualizer's own measure rounds, and three pairs per view are a
 * third of the view. At mount, what is known already, so mounting reads no layout; the observer's
 * first report follows before the frame paints.
 */
function measurePair(
  element: HTMLDivElement,
  entry: ResizeObserverEntry | undefined,
  instance: Virtualizer<HTMLDivElement, HTMLDivElement>,
): number {
  const box = entry?.borderBoxSize?.[0]
  if (box) return box.blockSize
  const index = instance.indexFromElement(element)
  return (
    instance.itemSizeCache.get(instance.options.getItemKey(index)) ??
    instance.options.estimateSize(index)
  )
}

export function RevisionLinkSheets({
  rows,
  selectedIndex,
  collapsed,
  perView,
  wantScroll,
  empty,
  onTopRow,
  onFocusLost,
  renderRow,
}: {
  rows: readonly RevisionLinkRow[]
  /** The selected row's place in `rows`; -1: none. */
  selectedIndex: number
  /** Collapsed pairs, by `revisionLinkRowKey`. */
  collapsed: ReadonlySet<string>
  perView: '1' | '2' | '3'
  /** Set: bring the selected pair to the top once rendered. */
  wantScroll: RefObject<boolean>
  /** Shown instead of the rows. */
  empty: ReactNode
  /** The pair now at the top of a scroll that was not asked for. */
  onTopRow(rowId: string): void
  /** The focused element left with an unmounted pair. */
  onFocusLost(): void
  renderRow(
    row: RevisionLinkRow,
    index: number,
    measure: (node: HTMLDivElement | null) => void,
  ): ReactNode
}) {
  const scroller = useRef<HTMLDivElement | null>(null)
  // `clientHeight`, not the virtualizer's rect: that one is scaled while the dialog zooms in.
  const [viewHeight, setViewHeight] = useState(0)
  useLayoutEffect(() => {
    const element = scroller.current
    const View = element?.ownerDocument.defaultView?.ResizeObserver
    if (!element || !View) return
    const read = () => setViewHeight(element.clientHeight)
    read()
    const observer = new View(read)
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  // A pair's size follows from whether it is collapsed, Per view and the view's height; each of them
  // in the key means a size saved under another state is simply not asked for.
  const getItemKey = useCallback(
    (index: number) => {
      const key = revisionLinkRowKey(rows[index]!)
      return collapsed.has(key) ? `${key}|line` : `${key}|${perView}|${viewHeight}`
    },
    [rows, collapsed, perView, viewHeight],
  )
  const virtualizer = useVirtualizer<HTMLDivElement, HTMLDivElement>({
    count: rows.length,
    getScrollElement: () => scroller.current,
    getItemKey,
    estimateSize: (index) =>
      collapsed.has(revisionLinkRowKey(rows[index]!))
        ? COLLAPSED_ESTIMATE_PX
        : Math.max(viewHeight / Number(perView), EXPANDED_MIN_PX),
    measureElement: measurePair,
    overscan: OVERSCAN,
  })

  /** The scroll asked for is on its way: its stops select nothing. */
  const ownScroll = useRef(false)
  useLayoutEffect(() => {
    const element = scroller.current
    if (!wantScroll.current || !element || !viewHeight || selectedIndex < 0) return
    wantScroll.current = false
    const top = virtualizer.getOffsetForIndex(selectedIndex, 'start')?.[0]
    if (top === undefined) return
    ownScroll.current = Math.abs(top - element.scrollTop) > AT_TOP_SLACK_PX
    virtualizer.scrollToIndex(selectedIndex, { align: 'start' })
  })

  // A pair that unmounts takes the focus with it, and with it the dialog's keys.
  useLayoutEffect(() => {
    const doc = scroller.current?.ownerDocument
    if (doc?.activeElement === doc?.body) onFocusLost()
  })

  const latest = useRef({ rows, selectedIndex, onTopRow })
  latest.current = { rows, selectedIndex, onTopRow }
  const frame = useRef(0)
  const onScroll = () => {
    const view = scroller.current?.ownerDocument.defaultView
    if (!view) return
    view.cancelAnimationFrame(frame.current)
    frame.current = view.requestAnimationFrame(() => {
      const element = scroller.current
      if (!element) return
      const { rows, selectedIndex, onTopRow } = latest.current
      // Where the selected pair belongs, also when it is a last pair that cannot reach the top: the
      // selection stands.
      const belongs =
        selectedIndex >= 0 ? virtualizer.getOffsetForIndex(selectedIndex, 'start')?.[0] : undefined
      if (belongs !== undefined && Math.abs(belongs - element.scrollTop) <= AT_TOP_SLACK_PX) {
        ownScroll.current = false
        return
      }
      if (ownScroll.current) return
      const at = nearestStartIndex(
        virtualizer.measurementsCache.map((item) => item.start),
        element.scrollTop,
      )
      const row = rows[at]
      if (row) onTopRow(row.id)
    })
  }
  useEffect(() => {
    const element = scroller.current
    return () => element?.ownerDocument.defaultView?.cancelAnimationFrame(frame.current)
  }, [])
  /** The person is scrolling: whatever was on its way has lost. */
  const onScrollInput = () => {
    ownScroll.current = false
  }

  const items = virtualizer.getVirtualItems()
  return (
    <div
      ref={scroller}
      className="min-h-0 flex-1 snap-y snap-proximity overflow-y-auto bg-muted [container-type:size] [overflow-anchor:none]"
      data-revision-link-rows
      onScroll={onScroll}
      onWheel={onScrollInput}
      onTouchMove={onScrollInput}
      onPointerDown={onScrollInput}
    >
      {empty ?? (
        <div
          style={{
            paddingTop: items[0]?.start ?? 0,
            paddingBottom: virtualizer.getTotalSize() - (items.at(-1)?.end ?? 0),
          }}
        >
          {items.map((item) =>
            renderRow(rows[item.index]!, item.index, virtualizer.measureElement),
          )}
        </div>
      )}
    </div>
  )
}
