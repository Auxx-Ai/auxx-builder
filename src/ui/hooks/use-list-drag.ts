import { useMotionValue, useReducedMotion } from 'motion/react'
import {
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react'
import { ownerDocument, ownerWindow } from '../../app-windows/owner'
import { gridDropSlot } from '../components/item-view-model'
import { TREE_ROW_INDENT_PX } from '../components/tree-row'
import {
  isDragPress,
  NOT_A_HANDLE,
  type PointerDrag,
  scrollerOf,
  startPointerDrag,
} from '../drag/drag-engine'
import { indexToSlot, stepToIndex } from './reorder'

/** Tree drags (tree list drag plan). */
export const TREE_DRAG = Object.freeze({
  /** A collapsed row opens when the pointer rests in its "into" band this long, ms (T4). */
  openAfterMs: 600,
  /** After a row opened, the drop place is measured every frame this long (its rows animate in), ms. */
  remeasureMs: 600,
})

/** Frames for a list to render a row it was scrolled to: the scroll is read, then the rows render. */
const RENDER_AFTER_SCROLL_FRAMES = 4

/**
 * Where a release puts the dragged rows: `slot` in a list (0: before the first row, the row count:
 * after the last), or in a tree before or after row `id` (as its sibling) or `into` it (at the end
 * of its rows).
 */
export type ListDropTarget = { kind: 'slot'; slot: number } | TreeDropTarget
export type TreeDropTarget = { kind: 'before' | 'after' | 'into'; id: string }

export interface ListDrag {
  /** The rows being dragged, in list order. */
  movingIds: readonly string[]
  /** The row the pointer took hold of. */
  grabId: string
  /** Where the pointer holds that row, px from its top-left corner, and the row's size. */
  grab: { x: number; y: number; width: number; height: number }
  /** `settling`: released, the ghost is on its way to its row. */
  phase: 'dragging' | 'settling'
  /** The drop place; null where a release changes nothing. */
  target: ListDropTarget | null
  /** The insertion line (or the outline of the row dropped into), px from the list's top-left corner; null without a target. */
  mark: InsertionMark | null
  /** The rows are tiles of a grid (`layout`: `grid`, or `auto` with tiles side by side). */
  grid: boolean
  /** Where the ghost settles (viewport px), once the list has the rows in their new places. */
  settleTo: { left: number; top: number } | null
}

/**
 * Where the insertion line is drawn, px from the list's top-left corner: across the list at `top`
 * (`line`, a tree's indented by `indentPx`), `vertical` between two tiles of a grid, from `top` for
 * `length` px at `left`, or `into`: the outline of the row a drop goes into, `height` px from `top`.
 */
export type InsertionMark =
  | { kind: 'line'; top: number; indentPx?: number }
  | { kind: 'vertical'; left: number; top: number; length: number }
  | { kind: 'into'; top: number; height: number; indentPx: number }

interface Live {
  /** The press (the shared engine, `src/ui/drag/drag-engine.ts`). */
  press: PointerDrag
  grabId: string
  grab: ListDrag['grab']
  movingIds: readonly string[]
  target: ListDropTarget | null
  mark: InsertionMark | null
  grid: boolean
  scroller: HTMLElement | null
  /** The "into" band the pointer rests in, since when, and whether it was opened. */
  hover: { id: string; since: number; done: boolean } | null
  /** Rows the drag opened (`onHoverOpen`), closed again unless the drop goes into them. */
  opened: string[]
  /** Measure the drop place every frame until then (rows animating in). */
  remeasureUntil: number
}

/** A tree's shape for `useListDrag`; `ids` are then its open rows in rendered order. */
export interface ListDragTree {
  parentOf: (id: string) => string | null
  /** The row's `TreeRow` depth: the line before or after it is indented by that many steps. */
  depthOf: (id: string) => number
  /** Whether a drop can go into the row (a folder); default: no row. */
  acceptsInto?: (id: string) => boolean
}

interface Options {
  /** The list's row ids in order, as the `data-list-drag-row` rows are rendered. */
  ids: readonly string[]
  selectedIds: readonly string[]
  disabled?: boolean
  /**
   * `list` (default): rows above one another, a horizontal line, the place from the pointer's
   * height. `grid`: tiles in lines, a vertical line between two tiles, the place from the line
   * under the pointer and the side of the tile (item views plan, "Page drag in a grid"). `auto`:
   * `grid` while rendered rows stand side by side (an `ItemView` in Icons), else `list`.
   */
  layout?: 'list' | 'grid' | 'auto'
  /** A tree: drops go before, after or into rows instead of slots (`layout` is then ignored). */
  tree?: ListDragTree
  /**
   * The area that scrolls at the drag's edges, for a list whose scroller is not an ancestor of
   * `listRef` (an `ItemView` in a bar, `handle.scroller()`); absent: the nearest scrolling ancestor.
   */
  scroller?: () => HTMLElement | null
  /** How `scroller` scrolls: `x` sideways (a one-line bar); default `y`. */
  scrollAxis?: 'x' | 'y'
  /**
   * Handle mode (RO1, RO11): a press starts a drag only on an element marked
   * `data-list-drag-handle` inside the row (`TreeRowGrip` with `label`), a finger's too (the grip
   * takes no scrolling); a press anywhere else in the row is left to it.
   */
  handle?: boolean
  /**
   * Keyboard moves (RO4), on a list (not a tree): Alt+↑ / Alt+↓ on a focused row, or anything in
   * it but a field, move its rows one place, Alt+⇧+↑ / Alt+⇧+↓ to the top or the bottom; plain ↑ /
   * ↓ on a `data-list-drag-handle` move one place. The rows are those a press would drag
   * (`dragIds`, the selection); the move goes through `canDrop` and `onDrop` as a slot, and the
   * focus goes back to what had it (the moved row's handle, or the row) once `ids` changed.
   */
  keyboard?: boolean
  /**
   * The rows a press on `grabId` drags, in order; default: the selected rows in `ids` order when
   * `grabId` is selected, else `grabId` alone.
   */
  dragIds?: (grabId: string) => readonly string[]
  /** Whether a release at `target` would change the order; default: every target. */
  canDrop?: (movingIds: readonly string[], target: ListDropTarget) => boolean
  /** The drag began; `grabId` is the pressed row (select it when it was not selected). */
  onStart?: (movingIds: readonly string[], grabId: string) => void
  onDrop: (movingIds: readonly string[], target: ListDropTarget) => void
  /**
   * A release outside the list's box: offered to another surface at `at` (viewport px of `doc`, the
   * list's document, where the drag ran), such as a detail board taking pages. True when it took
   * them: the rows go back, the list's order unchanged; false: the drop is the list's as before.
   */
  onDropOutside?: (
    movingIds: readonly string[],
    at: { x: number; y: number },
    doc: Document,
  ) => boolean
  /**
   * The pointer rested in a tree row's "into" band (`TREE_DRAG.openAfterMs`): open it when it is
   * collapsed, and say whether it was. A row opened so is closed again (`onHoverClose`) when the
   * drop does not go into it or among its rows, or the drag is cancelled.
   */
  onHoverOpen?: (id: string) => boolean
  onHoverClose?: (id: string) => void
  /**
   * A dropped row that is not rendered, in a list that renders only its rows in view: scrolls to it
   * and says whether it could, so the ghost still settles on it. Absent: every row is rendered.
   */
  scrollToRow?: (id: string) => boolean
}

/** A rendered row's box, px (any common origin). */
export interface DropRow {
  id: string
  top: number
  height: number
}

/**
 * The drop place of a dragged row among `rows` (the list's row boxes, top to bottom) for a pointer
 * at `y`: slot `i` is before row `i`, the row count after the last. Above a row's middle the slot
 * is before it, from the middle on after it.
 */
export function dropSlot(rows: readonly { top: number; height: number }[], y: number): number {
  const index = rows.findIndex((row) => y < row.top + row.height / 2)
  return index < 0 ? rows.length : index
}

/**
 * Where the rendered `rows` start in `ids`: a list that renders only its rows in view
 * (`TreeRowList` `virtualize`, `ItemView`) counts its slots in `ids` from the first rendered row.
 */
export function renderedStart(rows: readonly { id: string }[], ids: readonly string[]): number {
  return rows.length ? Math.max(0, ids.indexOf(rows[0].id)) : 0
}

/** The drop slot in `ids` for a pointer at `y` over the rendered `rows` (`dropSlot`, `renderedStart`). */
export function listDropSlot(rows: readonly DropRow[], y: number, ids: readonly string[]): number {
  return renderedStart(rows, ids) + dropSlot(rows, y)
}

/**
 * The drop place in a tree for a pointer at `y` over its rendered `rows` (top to bottom; Takeoff's
 * rule): the middle half of a row that `acceptsInto` drops into it; above a row's middle before it,
 * from the middle on after it. Above the first row before it, below the last after it.
 */
export function treeDropTarget(
  rows: readonly DropRow[],
  y: number,
  acceptsInto?: (id: string) => boolean,
): TreeDropTarget | null {
  if (!rows.length) return null
  const row = rows.find((candidate) => y < candidate.top + candidate.height)
  if (!row) return { kind: 'after', id: rows[rows.length - 1].id }
  const share = row.height ? (y - row.top) / row.height : 0.5
  if (acceptsInto?.(row.id) && share > 0.25 && share < 0.75) return { kind: 'into', id: row.id }
  return { kind: share < 0.5 ? 'before' : 'after', id: row.id }
}

/**
 * The mark of a tree target over `rows` (px from the list's top, `listHeight` its height): the line
 * indented to the target row's depth, before it, or after it and the rendered rows it holds;
 * `into` the row's outline. Null when the row is not rendered.
 */
export function treeDropMark(
  rows: readonly DropRow[],
  target: TreeDropTarget,
  depthOf: (id: string) => number,
  listHeight: number,
): InsertionMark | null {
  const index = rows.findIndex((row) => row.id === target.id)
  if (index < 0) return null
  const row = rows[index]
  const depth = depthOf(row.id)
  const indentPx = depth * TREE_ROW_INDENT_PX
  if (target.kind === 'into') return { kind: 'into', top: row.top, height: row.height, indentPx }
  const bottom = (box: DropRow) => box.top + box.height
  let edge: number
  if (target.kind === 'before')
    edge = index === 0 ? row.top : (bottom(rows[index - 1]) + row.top) / 2
  else {
    // After the row and the rows nested in it (deeper rows that follow it).
    let last = index
    while (last + 1 < rows.length && depthOf(rows[last + 1].id) > depth) last++
    const next = rows[last + 1]
    edge = next ? (bottom(rows[last]) + next.top) / 2 : bottom(rows[last])
  }
  return { kind: 'line', top: Math.max(1, Math.min(edge, listHeight - 1)), indentPx }
}

/** Whether a drop at `target` lands inside row `id` (into it, or among the rows it holds). */
export function dropsInside(
  tree: ListDragTree,
  target: ListDropTarget | null,
  id: string,
): boolean {
  if (!target || target.kind === 'slot') return false
  if (target.kind === 'into' && target.id === id) return true
  const seen = new Set<string>()
  for (let at = tree.parentOf(target.id); at !== null && !seen.has(at); at = tree.parentOf(at)) {
    if (at === id) return true
    seen.add(at)
  }
  return false
}

/** The `data-list-drag-row` rows of `list` in order, without those of a closing collapsible. */
const dragRows = (list: HTMLElement) =>
  [...list.querySelectorAll<HTMLElement>('[data-list-drag-row]')].filter(
    (row) => !row.closest('[data-collapsing]'),
  )

/** Whether two of the rendered rows stand side by side (a grid of tiles). */
function sideBySide(rows: readonly DOMRect[]): boolean {
  for (let i = 1; i < rows.length; i++)
    if (Math.abs(rows[i].top - rows[i - 1].top) < 1 && rows[i].left > rows[i - 1].left) return true
  return false
}

const sameMark = (a: InsertionMark | null, b: InsertionMark | null): boolean =>
  a === b || (!!a && !!b && JSON.stringify(a) === JSON.stringify(b))

const sameTarget = (a: ListDropTarget | null, b: ListDropTarget | null): boolean =>
  a === b ||
  (!!a &&
    !!b &&
    a.kind === b.kind &&
    (a.kind === 'slot' ? b.kind === 'slot' && a.slot === b.slot : 'id' in b && a.id === b.id))

const rowOf = (list: HTMLElement, id: string) =>
  dragRows(list).find((row) => row.dataset.listDragRow === id) ?? null

/** The keyboard move of a key press (`keyboard`), or null: not one. */
export function keyboardMove(
  event: { key: string; altKey: boolean; shiftKey: boolean; ctrlKey: boolean; metaKey: boolean },
  onHandle: boolean,
): 'up' | 'down' | 'top' | 'bottom' | null {
  if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return null
  if (event.ctrlKey || event.metaKey) return null
  const up = event.key === 'ArrowUp'
  if (event.altKey) return event.shiftKey ? (up ? 'top' : 'bottom') : up ? 'up' : 'down'
  return onHandle && !event.shiftKey ? (up ? 'up' : 'down') : null
}

/** The rows a press on `grabId` drags (`Options.dragIds`, else the selection or the row alone). */
function rowsToDrag(options: Options, grabId: string): readonly string[] {
  const { ids, selectedIds, dragIds } = options
  if (dragIds) return dragIds(grabId)
  const selected = new Set(selectedIds)
  return selected.has(grabId) ? ids.filter((id) => selected.has(id)) : [grabId]
}

/**
 * Dragging rows of a vertical list (or tiles of a grid, `layout`) to a new place, several at once,
 * without a drag library (`ReorderList` puts it together with a grip). The rows stay where they
 * are; the caller draws an insertion line at `drag.mark` (`InsertionLine`) and a ghost that follows
 * `pointer` (`DragGhost`).
 *
 * Put `listRef` and `listProps` on the list (a positioned element, for the line) and
 * `data-list-drag-row={id}` on each row. A press on a selected row drags every selected row, a
 * press on another row that row alone; the drag starts after 5 px, so clicks, double-clicks and the
 * context menu stay as they are, and the click that follows a release is dropped. Near the scroll
 * area's edges the list scrolls. Escape, a cancelled pointer or the window losing focus ends the
 * drag without a drop. Touch is left to scrolling, except on a handle (`handle`).
 *
 * With `handle` only a row's `data-list-drag-handle` starts the drag; with `keyboard` the rows
 * also move by Alt+↑ / Alt+↓ (RO4). `ReorderList` puts both together with the line and the ghost.
 *
 * After the release `drag.phase` is `settling` until the ghost reports `settled()`: `settleTo` is
 * the box of the first moved row (its `[data-list-drag-target]` part when it has one), or of the
 * grabbed row when nothing was dropped.
 *
 * With `tree` the rows are a tree's open rows, nested or not: a drop goes before or after a row
 * (the line indented to its depth) or into one that accepts it (the row outlined); a collapsed row
 * held under the pointer opens (`onHoverOpen`). Rows inside an element with `data-collapsing` (a
 * closing `AnimatedCollapsibleContent`) are not drop places.
 */
export function useListDrag(options: Options) {
  const latest = useRef(options)
  latest.current = options
  const reduceMotion = useReducedMotion() ?? false
  const reduce = useRef(reduceMotion)
  reduce.current = reduceMotion
  const listRef = useRef<HTMLDivElement>(null)
  const live = useRef<Live | null>(null)
  const [drag, setDrag] = useState<ListDrag | null>(null)
  /** The row the ghost settles on, measured once the list has rendered the drop. */
  const [settleId, setSettleId] = useState<{ id: string; reveal: boolean } | null>(null)
  const x = useMotionValue(0)
  const y = useMotionValue(0)

  /** The target and the line for the pointer's place, into the state when either changed. */
  const place = useCallback(() => {
    const state = live.current
    const list = listRef.current
    if (!state?.press.dragging || !list) return
    const { x: pointerX, y: pointerY } = state.press
    const elements = dragRows(list)
    const rows = elements.map((row) => row.getBoundingClientRect())
    const box = list.getBoundingClientRect()
    const { tree, canDrop } = latest.current
    // The rows' boxes from the list's top.
    const boxes = elements.map((row, index) => ({
      id: row.dataset.listDragRow ?? '',
      top: rows[index].top - box.top,
      height: rows[index].height,
    }))
    let grid = false
    let target: ListDropTarget | null
    let mark: InsertionMark | null = null
    if (tree) {
      const at = treeDropTarget(boxes, pointerY - box.top, tree.acceptsInto)
      const allowed = at && (canDrop?.(state.movingIds, at) ?? true) ? at : null
      target = allowed
      if (allowed) mark = treeDropMark(boxes, allowed, tree.depthOf, box.height)
      // The "into" band held: the row opens after a while (`tick`).
      const into = allowed?.kind === 'into' ? allowed.id : null
      if (!into) state.hover = null
      else if (state.hover?.id !== into)
        state.hover = { id: into, since: performance.now(), done: false }
    } else {
      const layout = latest.current.layout ?? 'list'
      grid = layout === 'grid' || (layout === 'auto' && sideBySide(rows))
      const inGrid = grid ? gridDropSlot(rows, pointerX, pointerY) : null
      const first = renderedStart(boxes, latest.current.ids)
      const among = inGrid
        ? inGrid.slot
        : listDropSlot(boxes, pointerY - box.top, latest.current.ids) - first
      const at: ListDropTarget = { kind: 'slot', slot: first + among }
      target = (canDrop?.(state.movingIds, at) ?? true) ? at : null
      if (target && rows.length) {
        if (inGrid?.marker) {
          mark = {
            kind: 'vertical',
            left: Math.max(1, Math.min(inGrid.marker.x - box.left, box.width - 1)),
            top: inGrid.marker.top - box.top,
            length: inGrid.marker.height,
          }
        } else if (!inGrid) {
          const edge =
            among === 0
              ? rows[0].top
              : among === rows.length
                ? rows[rows.length - 1].bottom
                : (rows[among - 1].bottom + rows[among].top) / 2
          mark = { kind: 'line', top: Math.max(1, Math.min(edge - box.top, box.height - 1)) }
        }
      }
    }
    if (sameTarget(target, state.target) && sameMark(mark, state.mark) && grid === state.grid)
      return
    state.target = target
    state.mark = mark
    state.grid = grid
    setDrag((current) => (current ? { ...current, target, mark, grid } : current))
  }, [])

  const settled = useCallback(() => {
    setSettleId(null)
    setDrag(null)
  }, [])

  /**
   * Ends the drag: the ghost goes to `id`'s row (scrolled into view after a drop); rows the drag
   * opened close again unless the drop (`dropped`) went into them. The engine has already
   * removed its listeners.
   */
  const finish = useCallback((id: string, reveal: boolean, dropped: ListDropTarget | null) => {
    const state = live.current
    if (!state) return
    live.current = null
    const { tree, onHoverClose } = latest.current
    if (tree)
      for (const opened of state.opened)
        if (!dropsInside(tree, dropped, opened)) onHoverClose?.(opened)
    if (!state.press.dragging) return
    if (reduce.current) {
      setDrag(null)
      return
    }
    setDrag((current) =>
      current ? { ...current, phase: 'settling', target: null, mark: null } : current,
    )
    setSettleId({ id, reveal })
  }, [])

  // Where the ghost's row is, a frame after the release: the list has rendered the drop by then.
  useEffect(() => {
    if (!settleId) return
    const win = ownerWindow(listRef.current)
    let tries = settleId.reveal && latest.current.scrollToRow ? RENDER_AFTER_SCROLL_FRAMES : 0
    let frame = 0
    const look = () => {
      const list = listRef.current
      const row = list && rowOf(list, settleId.id)
      if (!row) {
        if (tries > 0 && latest.current.scrollToRow?.(settleId.id)) {
          tries--
          frame = win.requestAnimationFrame(look)
        } else settled()
        return
      }
      if (settleId.reveal) row.scrollIntoView({ block: 'nearest' })
      const box = (
        row.querySelector<HTMLElement>('[data-list-drag-target]') ?? row
      ).getBoundingClientRect()
      setDrag((current) =>
        current ? { ...current, settleTo: { left: box.left, top: box.top } } : current,
      )
    }
    frame = win.requestAnimationFrame(look)
    return () => win.cancelAnimationFrame(frame)
  }, [settleId, settled])

  useEffect(
    () => () => {
      // Unmounted mid-drag: end the press without the drop or the callbacks.
      const state = live.current
      live.current = null
      state?.press.cancel()
    },
    [],
  )

  const onPointerDown = (event: ReactPointerEvent<HTMLElement>) => {
    const list = listRef.current
    if (!list || live.current || drag || latest.current.disabled) return
    const handle = latest.current.handle
      ? (event.target as Element).closest<HTMLElement>('[data-list-drag-handle]')
      : null
    if (latest.current.handle ? !handle || event.button !== 0 : !isDragPress(event)) return
    const row = (event.target as Element).closest<HTMLElement>('[data-list-drag-row]')
    const grabId = row?.dataset.listDragRow
    if (!row || grabId === undefined || !list.contains(row)) return
    if (handle && !row.contains(handle)) return
    const box = row.getBoundingClientRect()
    const grab = {
      x: event.clientX - box.left,
      y: event.clientY - box.top,
      width: box.width,
      height: box.height,
    }

    const press = startPointerDrag(event, {
      onStart: () => {
        const state = live.current
        if (!state) return
        state.movingIds = rowsToDrag(latest.current, grabId)
        const { scroller } = latest.current
        state.scroller = scroller ? scroller() : scrollerOf(list)
        latest.current.onStart?.(state.movingIds, grabId)
        setDrag({
          movingIds: state.movingIds,
          grabId,
          grab: state.grab,
          phase: 'dragging',
          target: null,
          mark: null,
          grid: false,
          settleTo: null,
        })
      },
      onMove: (moved) => {
        x.set(moved.x)
        y.set(moved.y)
        place()
      },
      // The list scrolls while the pointer rests in an edge band, faster the nearer the edge.
      scroller: () => live.current?.scroller ?? null,
      ...(options.scrollAxis ? { scrollAxis: options.scrollAxis } : {}),
      onScroll: () => place(),
      onFrame: (_, time) => {
        const state = live.current
        if (!state) return
        // A collapsed row held in its "into" band opens; its rows animate in, so measure again.
        const hover = state.hover
        if (hover && !hover.done && time - hover.since >= TREE_DRAG.openAfterMs) {
          hover.done = true
          if (latest.current.onHoverOpen?.(hover.id)) {
            state.opened.push(hover.id)
            state.remeasureUntil = time + TREE_DRAG.remeasureMs
          }
        }
        if (time < state.remeasureUntil) place()
      },
      onEnd: (ended, released) => {
        const state = live.current
        if (!state || state.press !== ended) return
        const { movingIds, target } = state
        // Released off the list: another surface may take the rows (a board).
        const list = listRef.current
        const box = list?.getBoundingClientRect()
        const outside =
          !!list &&
          !!box &&
          (ended.x < box.left || ended.x > box.right || ended.y < box.top || ended.y > box.bottom)
        if (
          released &&
          ended.dragging &&
          outside &&
          latest.current.onDropOutside?.(movingIds, { x: ended.x, y: ended.y }, ownerDocument(list))
        ) {
          finish(grabId, false, null)
          return
        }
        if (!released || !ended.dragging || target === null) {
          finish(grabId, false, null)
          return
        }
        latest.current.onDrop(movingIds, target)
        finish(movingIds[0], true, target)
      },
    })
    if (!press) return
    live.current = {
      press,
      grabId,
      grab,
      movingIds: [],
      target: null,
      mark: null,
      grid: false,
      scroller: null,
      hover: null,
      opened: [],
      remeasureUntil: 0,
    }
  }

  /** What to focus again after a keyboard move, once the list has rendered the new `ids`. */
  const refocus = useRef<{
    target: HTMLElement
    id: string
    handle: boolean
    ids: readonly string[]
  } | null>(null)
  useEffect(() => {
    const pending = refocus.current
    if (!pending || pending.ids === options.ids) return
    refocus.current = null
    const list = listRef.current
    if (!list || ownerDocument(list).activeElement === pending.target) return
    if (list.contains(pending.target)) {
      pending.target.focus()
      return
    }
    // The row was rendered anew: its handle, or the row itself.
    const row = rowOf(list, pending.id)
    const handle = pending.handle
      ? row?.querySelector<HTMLElement>('[data-list-drag-handle]')
      : null
    ;(handle ?? row)?.focus()
  }, [options.ids])

  const onKeyDown = (event: ReactKeyboardEvent<HTMLElement>) => {
    const list = listRef.current
    const { keyboard, tree, disabled, ids, canDrop, onDrop } = latest.current
    if (!keyboard || tree || disabled || !list || live.current || drag) return
    const target = event.target as HTMLElement
    const handle = target.closest('[data-list-drag-handle]')
    const step = keyboardMove(event, !!handle)
    if (!step) return
    const row = target.closest<HTMLElement>('[data-list-drag-row]')
    const id = row?.dataset.listDragRow
    if (!row || id === undefined || !list.contains(row)) return
    // A field keeps its own arrows (Alt+↑ goes to the start of a text area's line).
    if (!handle && target !== row && target.closest(NOT_A_HANDLE)) return
    event.preventDefault()
    event.stopPropagation()
    const movingIds = rowsToDrag(latest.current, id)
    const toIndex = stepToIndex(ids, movingIds, step)
    if (toIndex === null) return
    const at: ListDropTarget = { kind: 'slot', slot: indexToSlot(ids, movingIds, toIndex) }
    if (!(canDrop?.(movingIds, at) ?? true)) return
    refocus.current = { target, id, handle: !!handle, ids }
    onDrop(movingIds, at)
  }

  return {
    listRef,
    listProps: { onPointerDown, onKeyDown },
    /** The drag in progress (its ghost still settling counts), else null. */
    drag,
    /** The pointer's place in the viewport, for the ghost. */
    pointer: { x, y },
    /** The ghost arrived: the drag is over. */
    settled,
  }
}
