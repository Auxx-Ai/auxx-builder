/**
 * The finger's gestures on the grid's body: a press that is a tap, a scroll or a hold only once it
 * ends or stays, and the drag of a corner of the selection.
 */
import type { PointerEvent } from 'react'
import { ownerWindow } from '../../app-windows/owner'
import { LONG_PRESS_MS } from '../lib/pointer-kind'
import { endpointAt, type GridIndex, rangeBounds } from './range'
import type { SelectionStore } from './selection-store'
import type { RangeEndpoint } from './types'
import type { PointerDragBegin } from './use-pointer-drag'

/** How far inside the selection a corner handle's own cell is looked up, px. */
const RANGE_HANDLE_INSIDE_PX = 4
/** A finger's tap stays a tap within this. */
const TOUCH_SLOP_PX = 10

/** The finger on the body: a tap in the making, or a hold that opened the cell's menu. */
export interface TouchPress {
  held: boolean
  end(): void
}

/** Follows the finger of `e`: `onTap` when it lifts unmoved, the cell's menu when it is held. */
export function startTouchPress(e: PointerEvent<HTMLDivElement>, onTap?: () => void): TouchPress {
  const doc = e.currentTarget.ownerDocument
  const win = ownerWindow(e.currentTarget)
  const start = { x: e.clientX, y: e.clientY }
  const { pointerId } = e
  const target = e.target as HTMLElement
  const press = { held: false, end: () => {} }
  const timer = win.setTimeout(() => {
    press.held = true
    press.end()
    if (target.closest('[data-grid-toggle], [data-grid-check]')) return
    // The finger lifting is no tap: the click after it would close the menu it opened.
    doc.addEventListener('touchend', (ev) => ev.preventDefault(), {
      capture: true,
      once: true,
      passive: false,
    })
    // The host's own row menu listens for the browser's event, which Safari never sends.
    target.dispatchEvent(
      new win.MouseEvent('contextmenu', {
        bubbles: true,
        cancelable: true,
        clientX: start.x,
        clientY: start.y,
      }),
    )
  }, LONG_PRESS_MS)
  const over = (ev: globalThis.PointerEvent) => {
    if (ev.pointerId !== pointerId) return
    if (
      ev.type === 'pointermove' &&
      Math.hypot(ev.clientX - start.x, ev.clientY - start.y) < TOUCH_SLOP_PX
    )
      return
    press.end()
    if (ev.type === 'pointerup') onTap?.()
  }
  const events = ['pointermove', 'pointerup', 'pointercancel'] as const
  press.end = () => {
    win.clearTimeout(timer)
    for (const type of events) doc.removeEventListener(type, over)
  }
  for (const type of events) doc.addEventListener(type, over)
  return press
}

/**
 * A finger on a corner handle of the selection. The press goes on to the body, so a tap on the
 * handle is a tap on the cell under it.
 */
export function dragRangeHandle(
  e: PointerEvent<HTMLDivElement>,
  corner: 'start' | 'end',
  grid: {
    store: SelectionStore
    index(): GridIndex
    cellAt(x: number, y: number): { rowIndex: number; colIndex: number } | null
    beginDrag(drag: PointerDragBegin): void
    /** The corner was dragged and let go. */
    onEnd(focus: RangeEndpoint): void
  },
): void {
  const { store, cellAt, beginDrag } = grid
  const range = store.get().range
  if (!range) return
  const b = rangeBounds(range)
  const index = grid.index()
  const fixed =
    corner === 'end' ? endpointAt(index, b.top, b.left) : endpointAt(index, b.bottom, b.right)
  if (!fixed) return
  // The corner lies between cells: it follows the finger from just inside the selection.
  const box = e.currentTarget.getBoundingClientRect()
  const inside = corner === 'end' ? -RANGE_HANDLE_INSIDE_PX : RANGE_HANDLE_INSIDE_PX
  const dx = box.left + box.width / 2 - e.clientX + inside
  const dy = box.top + box.height / 2 - e.clientY + inside
  const start = { x: e.clientX, y: e.clientY }
  let moved = false
  beginDrag({
    pointerId: e.pointerId,
    x: e.clientX,
    y: e.clientY,
    onMove: (x, y) => {
      moved ||= Math.hypot(x - start.x, y - start.y) >= TOUCH_SLOP_PX
      const cell = moved ? cellAt(x + dx, y + dy) : null
      const focus = cell && endpointAt(grid.index(), cell.rowIndex, cell.colIndex)
      const now = store.get().range
      if (
        focus &&
        (focus.rowIndex !== now?.focus.rowIndex || focus.colIndex !== now.focus.colIndex)
      )
        store.set({ range: { anchor: fixed, focus } })
    },
    onEnd: () => {
      const now = store.get().range
      if (moved && now) grid.onEnd(now.focus)
    },
  })
}
