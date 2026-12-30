/**
 * The pointer drag engine shared by `useListDrag` (rows of one list) and the drag session
 * (`drag-session.tsx`, drags from one place to rows elsewhere; tree list drag plan): the press, the
 * 5 px threshold, the grabbing cursor, a frame tick with edge scrolling, Escape, a cancelled
 * pointer and the window losing focus, and dropping the click that follows a release. No drag
 * library and no HTML drag and drop (only files from the system use that).
 *
 * One drag at a time: a press while another drag is live starts nothing, so a list's own drag and
 * the session never run together. The drag belongs to the window of the press (a popped-out tile's
 * window, tile windows brief case 2): its listeners, frames, cursor and selection are that window's.
 */
import { ownerWindow } from '../../app-windows/owner'

/** The drag engine's constants. */
export const DRAG_ENGINE = Object.freeze({
  /** The pointer travel that turns a press into a drag, px. */
  thresholdPx: 5,
  /** The band at a scroll area's top and bottom edge (or sides, `scrollAxis`) that scrolls it, px. */
  scrollEdgePx: 40,
  /** The scroll speed with the pointer at the edge itself, px per second. */
  scrollPxPerS: 900,
  /** The longest frame step edge scrolling counts, ms (after a stall). */
  maxFrameMs: 50,
})

/** Parts of a row that keep their own press: fields, the checkbox, switches, menu buttons. */
export const NOT_A_HANDLE =
  'input, textarea, select, [role="checkbox"], [role="switch"], [role="combobox"], [aria-haspopup="menu"], [contenteditable="true"], [data-list-drag-ignore]'

/** Whether a press can start a drag: the main button of a mouse or pen, not on a field or switch. */
export function isDragPress(event: {
  button: number
  pointerType: string
  target: EventTarget | null
}): boolean {
  if (event.button !== 0 || event.pointerType === 'touch') return false
  const target = event.target as Element | null
  return !!target && typeof target.closest === 'function' && !target.closest(NOT_A_HANDLE)
}

/**
 * How fast an area scrolls for a pointer at `y` (viewport px) over its box: −1 at its top edge
 * to 1 at its bottom edge, 0 outside the edge bands.
 */
export function edgeScrollDepth(
  area: { top: number; bottom: number },
  y: number,
  edgePx: number = DRAG_ENGINE.scrollEdgePx,
): number {
  const above = area.top + edgePx - y
  const below = y - (area.bottom - edgePx)
  if (above > 0) return -Math.min(1, above / edgePx)
  if (below > 0) return Math.min(1, below / edgePx)
  return 0
}

/**
 * `edgeScrollDepth` sideways: −1 at the area's left edge to 1 at its right edge, for a pointer over
 * the area's height only (a drag leaving a one-line bar for a board scrolls nothing under it).
 */
export function sidewaysScrollDepth(
  area: { left: number; right: number; top: number; bottom: number },
  pointer: { x: number; y: number },
  edgePx: number = DRAG_ENGINE.scrollEdgePx,
): number {
  if (pointer.y < area.top || pointer.y > area.bottom) return 0
  return edgeScrollDepth({ top: area.left, bottom: area.right }, pointer.x, edgePx)
}

/**
 * `edgeScrollDepth` for a list in a band (a wrapped sheet bar, `scrollAxis: 'y'`): only inside it. A
 * pointer past it is a drag leaving for a board, not asking for more of the list.
 */
export function bandScrollDepth(
  area: { left: number; right: number; top: number; bottom: number },
  pointer: { x: number; y: number },
  edgePx: number = DRAG_ENGINE.scrollEdgePx,
): number {
  const inside =
    pointer.x >= area.left &&
    pointer.x <= area.right &&
    pointer.y >= area.top &&
    pointer.y <= area.bottom
  return inside ? edgeScrollDepth(area, pointer.y, edgePx) : 0
}

/** The nearest ancestor of `element` that scrolls vertically and has more to show. */
export function scrollerOf(element: Element | null): HTMLElement | null {
  for (let parent = element?.parentElement ?? null; parent; parent = parent.parentElement) {
    const overflow = ownerWindow(parent).getComputedStyle(parent).overflowY
    if ((overflow === 'auto' || overflow === 'scroll') && parent.scrollHeight > parent.clientHeight)
      return parent
  }
  return null
}

/** A press being tracked, then dragged. */
export interface PointerDrag {
  readonly pointerId: number
  readonly startX: number
  readonly startY: number
  /** The last pointer position, viewport px. */
  readonly x: number
  readonly y: number
  /** Past the threshold. */
  readonly dragging: boolean
  /** Ends it as a cancel (`onEnd(…, false)`). */
  cancel(): void
}

export interface PointerDragHandlers {
  /** The press went past the threshold: the drag begins. */
  onStart(drag: PointerDrag): void
  /** The pointer moved while dragging. */
  onMove(drag: PointerDrag): void
  /** Every frame while dragging (after edge scrolling). */
  onFrame?(drag: PointerDrag, time: number): void
  /** The area scrolled in its edge bands while dragging; null: none. */
  scroller?(drag: PointerDrag): HTMLElement | null
  /** `x`: the area scrolls sideways, at its left and right edges; default `y`. */
  scrollAxis?: 'x' | 'y'
  /** Something scrolled while dragging (the edge scroll or the page). */
  onScroll?(drag: PointerDrag): void
  /**
   * The press ended: `released` when the pointer went up (the click that follows is dropped when
   * it was dragging), else Escape, a cancelled pointer or the window losing focus. Listeners and
   * the cursor are already restored.
   */
  onEnd(drag: PointerDrag, released: boolean): void
}

let live: PointerDrag | null = null

/** Whether a press is being tracked or dragged anywhere. */
export function pointerDragLive(): boolean {
  return live !== null
}

/**
 * Tracks the press `event` (call from `pointerdown`), or null when another drag is live. The
 * handlers are called from listeners on the press's window until `onEnd`.
 */
export function startPointerDrag(
  event: { pointerId: number; clientX: number; clientY: number; target: EventTarget | null },
  handlers: PointerDragHandlers,
): PointerDrag | null {
  if (live) return null
  const win = ownerWindow(event.target)
  let ended = false
  let frame = 0
  let time = 0
  let restoreBody: (() => void) | null = null
  const drag = {
    pointerId: event.pointerId,
    startX: event.clientX,
    startY: event.clientY,
    x: event.clientX,
    y: event.clientY,
    dragging: false,
    cancel: () => end(false),
  }

  const tick = (now: number) => {
    if (ended) return
    const elapsed = Math.min(DRAG_ENGINE.maxFrameMs, now - time)
    time = now
    const scroller = handlers.scroller?.(drag) ?? null
    if (scroller) {
      const step = (depth: number) => (depth * DRAG_ENGINE.scrollPxPerS * elapsed) / 1000
      const box = scroller.getBoundingClientRect()
      if (handlers.scrollAxis === 'x') {
        const depth = sidewaysScrollDepth(box, drag)
        if (depth) {
          const before = scroller.scrollLeft
          scroller.scrollLeft = before + step(depth)
          if (scroller.scrollLeft !== before) handlers.onScroll?.(drag)
        }
      } else {
        const depth =
          handlers.scrollAxis === 'y' ? bandScrollDepth(box, drag) : edgeScrollDepth(box, drag.y)
        if (depth) {
          const before = scroller.scrollTop
          scroller.scrollTop = before + step(depth)
          if (scroller.scrollTop !== before) handlers.onScroll?.(drag)
        }
      }
    }
    handlers.onFrame?.(drag, now)
    if (!ended) frame = win.requestAnimationFrame(tick)
  }

  const begin = () => {
    drag.dragging = true
    time = performance.now()
    const body = win.document.body
    const restore = { cursor: body.style.cursor, userSelect: body.style.userSelect }
    body.style.cursor = 'grabbing'
    body.style.userSelect = 'none'
    win.getSelection()?.removeAllRanges()
    restoreBody = () => {
      body.style.cursor = restore.cursor
      body.style.userSelect = restore.userSelect
    }
    frame = win.requestAnimationFrame(tick)
    handlers.onStart(drag)
  }

  const move = (moved: PointerEvent) => {
    if (moved.pointerId !== drag.pointerId) return
    drag.x = moved.clientX
    drag.y = moved.clientY
    if (!drag.dragging) {
      if (Math.hypot(drag.x - drag.startX, drag.y - drag.startY) < DRAG_ENGINE.thresholdPx) return
      begin()
      if (ended) return
    }
    handlers.onMove(drag)
  }
  const up = (released: PointerEvent) => {
    if (released.pointerId !== drag.pointerId) return
    if (drag.dragging) {
      // The click the browser sends for this release is not a click on what is under it.
      const swallow = (click: MouseEvent) => {
        click.stopPropagation()
        click.preventDefault()
      }
      win.addEventListener('click', swallow, { capture: true, once: true })
      win.setTimeout(() => win.removeEventListener('click', swallow, { capture: true }), 0)
    }
    end(true)
  }
  const cancel = () => end(false)
  const key = (pressed: KeyboardEvent) => {
    if (pressed.key !== 'Escape' || !drag.dragging) return
    pressed.preventDefault()
    pressed.stopPropagation()
    end(false)
  }
  const scrolled = () => {
    if (drag.dragging) handlers.onScroll?.(drag)
  }

  function end(released: boolean) {
    if (ended) return
    ended = true
    if (live === drag) live = null
    win.removeEventListener('pointermove', move)
    win.removeEventListener('pointerup', up)
    win.removeEventListener('pointercancel', cancel)
    win.removeEventListener('blur', cancel)
    win.removeEventListener('keydown', key, { capture: true })
    win.removeEventListener('scroll', scrolled, { capture: true })
    win.cancelAnimationFrame(frame)
    restoreBody?.()
    handlers.onEnd(drag, released)
  }

  win.addEventListener('pointermove', move)
  win.addEventListener('pointerup', up)
  win.addEventListener('pointercancel', cancel)
  win.addEventListener('blur', cancel)
  win.addEventListener('keydown', key, { capture: true })
  win.addEventListener('scroll', scrolled, { capture: true, passive: true })
  live = drag
  return drag
}
