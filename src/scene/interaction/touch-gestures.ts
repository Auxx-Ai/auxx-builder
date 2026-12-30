/**
 * Touch gestures of the canvas (touch and mobile, F10 and F14): the double tap and the long press,
 * detected from pointer events with the times and distances of `TOUCH_POINTER`. A browser's own
 * `dblclick` and `contextmenu` for a finger are not relied on (iOS sends neither reliably).
 */
import { useEffect } from 'react'
import { ownerWindow } from '../../app-windows/owner'
import { TOUCH_POINTER } from '../../config/editor-policy'
import { pointerKind } from '../../ui/lib/pointer-kind'

/** A screen position (client pixels). */
export interface GesturePoint {
  x: number
  y: number
}

/** A press or release: where and when (milliseconds, as `event.timeStamp`). */
export interface GestureSample extends GesturePoint {
  time: number
}

type TapPolicy = { dragThresholdPx: number; longPressMs: number }
type DoubleTapPolicy = { doubleTapMs: number; doubleTapPx: number }

const apart = (a: GesturePoint, b: GesturePoint) => Math.hypot(a.x - b.x, a.y - b.y)

/**
 * The pointer type of an event. A mouse event without one (Safari's `click` and every `dblclick`)
 * takes the kind of the last pointer.
 */
export const pointerTypeOf = (event: MouseEvent): string =>
  (event as Partial<PointerEvent>).pointerType || pointerKind()

/** A press and its release make a tap: released within the drag threshold, before a long press. */
export const isTap = (
  down: GestureSample,
  up: GestureSample,
  policy: TapPolicy = TOUCH_POINTER,
): boolean => apart(down, up) <= policy.dragThresholdPx && up.time - down.time < policy.longPressMs

/**
 * Double-tap detection: `tap` takes each finished tap and answers whether it is the second of a
 * double tap (within the policy's time and distance of the one before). A double tap uses both
 * taps up, so a third tap starts again.
 */
export function createDoubleTapDetector(policy: DoubleTapPolicy = TOUCH_POINTER) {
  let first: GestureSample | null = null
  return {
    tap(tap: GestureSample): boolean {
      const double =
        !!first &&
        tap.time - first.time <= policy.doubleTapMs &&
        apart(first, tap) <= policy.doubleTapPx
      first = double ? null : tap
      return double
    },
    reset() {
      first = null
    },
  }
}

/** Opens the canvas's context menu at a client position, as a right-click there does. */
export function sendContextMenu(canvas: HTMLCanvasElement, at: GesturePoint): void {
  const view = ownerWindow(canvas)
  canvas.dispatchEvent(
    new view.MouseEvent('contextmenu', {
      bubbles: true,
      cancelable: true,
      view,
      button: 2,
      clientX: at.x,
      clientY: at.y,
    }),
  )
}

/**
 * Long-press detection with its own timer: `down` arms it, `fire` runs with the press position
 * once the finger has rested for the policy's time. A move beyond the drag threshold cancels it
 * (the press is a drag then), as does `cancel` (release, a second finger, the browser's own menu).
 */
export function createLongPress(
  fire: (at: GesturePoint) => void,
  policy: TapPolicy = TOUCH_POINTER,
) {
  let pending: { at: GesturePoint; timer: ReturnType<typeof setTimeout> } | null = null
  const cancel = () => {
    if (pending) clearTimeout(pending.timer)
    pending = null
  }
  return {
    down(at: GesturePoint) {
      cancel()
      const timer = setTimeout(() => {
        pending = null
        fire(at)
      }, policy.longPressMs)
      pending = { at, timer }
    },
    move(at: GesturePoint) {
      if (pending && apart(pending.at, at) > policy.dragThresholdPx) cancel()
    },
    cancel,
    pending: () => !!pending,
  }
}

/** How long the second tap's `click` may take to follow its release before the double tap fires without it. */
const CLICK_WAIT_MS = 300

const EDITABLE = 'input,textarea,select,[contenteditable=true]'

const installed = new WeakMap<HTMLElement, { count: number; remove: () => void }>()

/**
 * Turns a touch double tap inside `container` into a `dblclick` event at the tapped element, so
 * every double-click entry point (React, the canvas listeners and the scene's meshes alike) also
 * answers a double tap. The event is sent after the second tap's `click`, the order a mouse gives
 * (click, click, double-click). A `dblclick` the browser itself sends for a finger is stopped, so
 * no entry point runs twice. Installed once per container, however many callers ask.
 */
export function installTouchDoubleTap(container: HTMLElement): () => void {
  const release = () => {
    const entry = installed.get(container)
    if (!entry || --entry.count > 0) return
    installed.delete(container)
    entry.remove()
  }
  const existing = installed.get(container)
  if (existing) {
    existing.count += 1
    return release
  }
  const detector = createDoubleTapDetector()
  const fingers = new Set<number>()
  let press: (GestureSample & { pointer: number }) | null = null
  let lastPointerType = ''
  let waiting: { at: GesturePoint; timer: ReturnType<typeof setTimeout> } | null = null
  const send = () => {
    if (!waiting) return
    const { at, timer } = waiting
    clearTimeout(timer)
    waiting = null
    // The element under the finger now, as a mouse double-click's target is.
    const target = container.ownerDocument.elementFromPoint(at.x, at.y)
    if (!target || !container.contains(target) || target.closest(EDITABLE)) return
    target.dispatchEvent(
      new MouseEvent('dblclick', {
        bubbles: true,
        cancelable: true,
        composed: true,
        view: container.ownerDocument.defaultView,
        detail: 2,
        clientX: at.x,
        clientY: at.y,
      }),
    )
  }
  const drop = () => {
    if (waiting) clearTimeout(waiting.timer)
    waiting = null
  }
  const down = (event: PointerEvent) => {
    lastPointerType = event.pointerType
    drop()
    if (event.pointerType !== 'touch') return
    // A second finger makes it a pan or pinch, never a tap.
    if (fingers.size) {
      press = null
      detector.reset()
    } else
      press = {
        pointer: event.pointerId,
        x: event.clientX,
        y: event.clientY,
        time: event.timeStamp,
      }
    fingers.add(event.pointerId)
  }
  const up = (event: PointerEvent) => {
    if (event.pointerType !== 'touch') return
    fingers.delete(event.pointerId)
    const started = press
    press = null
    if (started?.pointer !== event.pointerId) return
    const released = { x: event.clientX, y: event.clientY, time: event.timeStamp }
    if (!isTap(started, released)) {
      detector.reset()
      return
    }
    // Sent at the press position: the scene's click handling compares with the press, and a
    // finger's release may lie a few pixels from it.
    if (detector.tap(released))
      waiting = { at: { x: started.x, y: started.y }, timer: setTimeout(send, CLICK_WAIT_MS) }
  }
  const cancel = (event: PointerEvent) => {
    fingers.delete(event.pointerId)
    if (press?.pointer === event.pointerId) press = null
    detector.reset()
  }
  const click = (event: MouseEvent) => {
    // After every listener of the second tap's click has run.
    if (waiting && event.isTrusted) setTimeout(send, 0)
  }
  const nativeDoubleClick = (event: MouseEvent) => {
    if (event.isTrusted && lastPointerType === 'touch') event.stopImmediatePropagation()
  }
  const capture = { capture: true }
  container.addEventListener('pointerdown', down, capture)
  container.addEventListener('pointerup', up, capture)
  container.addEventListener('pointercancel', cancel, capture)
  container.addEventListener('click', click, capture)
  container.addEventListener('dblclick', nativeDoubleClick, capture)
  installed.set(container, {
    count: 1,
    remove: () => {
      drop()
      container.removeEventListener('pointerdown', down, capture)
      container.removeEventListener('pointerup', up, capture)
      container.removeEventListener('pointercancel', cancel, capture)
      container.removeEventListener('click', click, capture)
      container.removeEventListener('dblclick', nativeDoubleClick, capture)
    },
  })
  return release
}

/**
 * A double-click entry point on or over `canvas` also answers a touch double tap
 * (`installTouchDoubleTap` on the canvas's container, which holds the DOM overlays too).
 */
export function useTouchDoubleTap(canvas: HTMLElement) {
  useEffect(() => installTouchDoubleTap(canvas.parentElement ?? canvas), [canvas])
}
