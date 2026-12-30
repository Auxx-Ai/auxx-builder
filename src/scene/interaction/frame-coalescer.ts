import { listenAppWindows } from '../../app-windows/listen'
import { ownerWindow, type WindowOwner } from '../../app-windows/owner'
import { beforeSceneFrame, dropSceneFrame } from './scene-frame'

/**
 * Pointer moves once per animation frame. A mouse or pen can report several moves per frame, and a
 * drag, draw, placement or marquee move makes the app run a full command preview and render: only
 * the latest sample of a frame is worth that. `push` keeps the latest move and delivers it in the
 * next animation frame; every other phase of the gesture (its end or cancel, a click, a key step)
 * calls `flush` first, so the last position is never lost and nothing overtakes a move.
 *
 * The move is delivered at the start of R3F's loop pass of that frame (`scene-frame.ts`), so what
 * it writes (the pointer overlay store, a drag preview) is drawn in the same frame instead of the
 * next. Only the latest sample matters: `getCoalescedEvents` would hand over the samples this
 * drops, and `getPredictedEvents` would put the glyphs ahead of the system cursor, which is drawn
 * unpredicted; neither is used.
 */
export interface FrameCoalescer {
  /**
   * Keeps `deliver` as the pending move, in place of an earlier one of the same `key` (a pointer
   * id, a gesture). A pending move of another key is delivered first: two fingers, or two
   * gestures, never swallow each other's samples.
   */
  push(deliver: () => void, key?: unknown): void
  /** Delivers the pending move now, if any. */
  flush(): void
  /** Drops the pending move and its frame (unmount). */
  cancel(): void
}

/**
 * `owner`: the element (the canvas) whose window's frames deliver the moves, since a view in a tile
 * window draws on that window's frames; the main window's without one.
 */
export function createFrameCoalescer(owner?: WindowOwner): FrameCoalescer {
  let pending: { deliver: () => void; key: unknown } | null = null,
    frame = 0,
    frames: Window | null = null
  /** The pending move, taken off the frame; a move it pushes while delivered starts a new one. */
  const take = () => {
    if (frame) frames?.cancelAnimationFrame(frame)
    frame = 0
    dropSceneFrame(flush)
    const move = pending
    pending = null
    return move
  }
  const flush = () => take()?.deliver()
  return {
    push(deliver, key) {
      if (pending && pending.key !== key) flush()
      pending = { deliver, key }
      if (frame) return
      frames = ownerWindow(owner)
      // R3F's loop frame first (requested here, so it runs before the fallback below).
      beforeSceneFrame(flush)
      frame = frames.requestAnimationFrame(flush)
    },
    flush,
    cancel: () => void take(),
  }
}

/**
 * Every event that is no pointer move and may act on what a move left behind: a press or release,
 * a click, a key, the context menu, the pointer leaving, a lost capture or the window losing focus.
 */
const SETTLING_EVENTS = [
  'pointerdown',
  'pointerup',
  'pointercancel',
  'lostpointercapture',
  'pointerleave',
  'click',
  'dblclick',
  'contextmenu',
  'keydown',
  'blur',
] as const

/**
 * Calls `flush` before any listener of the page sees an event that is no pointer move (capture
 * phase on every app window, which every listener on the canvas and the app's key handlers come
 * after). Returns the function that removes the listeners.
 */
export function flushBeforeOtherEvents(flush: () => void) {
  const listening = new AbortController()
  const options = { capture: true, signal: listening.signal }
  for (const type of SETTLING_EVENTS) listenAppWindows('window', type, flush, options)
  return () => listening.abort()
}
