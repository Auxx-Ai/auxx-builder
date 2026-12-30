/**
 * The floating surface: one implementation of what floats over the app. The caller renders a room
 * (`roomRef`, positioned, taking no pointer) and in it the surface (`surfaceRef`, with
 * `surfaceProps`), and spreads `grip` on the grip. The surface owns:
 *
 * - **Placement.** A corner or fractions of the room (`floating-panel-placement.ts`), saved by the
 *   caller. Fully inside the margins, or with an `overhang`.
 * - **Drag.** By the CSS `translate` property with no render until the drop, so the bob's `transform`
 *   composes on the same element. A drop calls `onPlace` and settles onto the new place on the
 *   flight's curve (the corner snap, FLT5, FLT6).
 * - **Flight.** `flyOut` and `flyIn`: to or from any measured rectangle, with size, corners and
 *   shadow transitioning. The frames are drawn alone until the finish, so nothing the room or the
 *   content does moves the box mid-flight. Works with a fixed size and with a height that follows
 *   the content, measured synchronously before the flight.
 * - **Bob and reduced motion.** `bob`; under reduced motion a flight calls its finish at once.
 *
 * All through the surface's own window (`ownerWindow`), so it works in tile windows.
 */
import {
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react'
import { ownerWindow } from '../../app-windows/owner'
import {
  type FloatingBox,
  type FloatingOverhang,
  type FloatingPlacement,
  type FloatingSize,
  floatingBox,
  floatingDraggedTopLeft,
  floatingDropPlacement,
} from '../floating-panel-placement'
import {
  boxInRoom,
  FLOATING_IDLE,
  type FloatingMotionState,
  flightInFrames,
  flightOutFrames,
  isFloatingFlight,
  parseTranslate,
} from './flight'
import {
  FLOATING_BOB,
  FLOATING_BOB_MS,
  FLOATING_FINISH_SLACK_MS,
  FLOATING_MOTION,
  FLOATING_MOTION_MS,
  prefersFloatingReducedMotion,
} from './motion'
import './floating-surface.css'

/** Pointer handlers for a surface's grip. */
export interface FloatingGripProps {
  onPointerDown: (event: ReactPointerEvent<HTMLElement>) => void
  onPointerMove: (event: ReactPointerEvent<HTMLElement>) => void
  onPointerUp: (event: ReactPointerEvent<HTMLElement>) => void
  onPointerCancel: (event: ReactPointerEvent<HTMLElement>) => void
  onLostPointerCapture: (event: ReactPointerEvent<HTMLElement>) => void
}

/** The surface's class (`floating-surface.css`); the grip's is `floating-grip`. */
export const FLOATING_SURFACE_CLASS = 'floating-surface'

/** What inside a grip takes its own press. */
export const FLOATING_GRIP_INTERACTIVE = 'button, a, input, textarea, select, [role="button"]'

export const isFloatingGripInteractive = (target: EventTarget): boolean =>
  !!(target as Partial<Element>).closest?.(FLOATING_GRIP_INTERACTIVE)

/** A rectangle in the window's client px, as `getBoundingClientRect` gives. */
export type FloatingClientRect = Pick<DOMRectReadOnly, 'left' | 'top' | 'width' | 'height'>

export interface FloatingSurfaceOptions {
  /** Where it rests. */
  placement: FloatingPlacement
  /**
   * A drop's placement, to save. Returns whether it changed: true must lead to a render, and the
   * settle starts after that render.
   */
  onPlace: (placement: FloatingPlacement) => boolean
  /**
   * The size at rest, or how it follows the room; null when it follows the content (measured, and
   * hidden until it is).
   */
  size: FloatingSize | ((room: FloatingSize) => FloatingSize) | null
  /** From the room's edges: where corners sit and, with no `overhang`, how far it may go. */
  marginPx?: number
  /** How near a corner a drop snaps to it. */
  snapPx?: number
  overhang?: FloatingOverhang
  /** A press on `target` starts no drag; by default, anything interactive inside the grip. */
  ignoreGrip?: (target: EventTarget) => boolean
  /** Off: a press on the grip does nothing. */
  gripEnabled?: boolean
  /**
   * The room's size, when the caller measures it (and renders it, so it moves in the same frame as
   * its own measure): no `roomRef` then, and this surface does not fly.
   */
  room?: FloatingSize
}

export interface FloatingFlightOptions {
  /** The target's corner radius (the surface's own look comes from its CSS). 0 by default. */
  targetRadius?: number
  /** Ran once when the flight ends, or at once under reduced motion. */
  onFinish?: () => void
}

export interface FloatingSurface<T extends HTMLElement> {
  roomRef: (element: HTMLElement | null) => void
  surfaceRef: (element: T | null) => void
  /** The room's measured size. */
  room: FloatingSize
  /** The room's size measured now. */
  measureRoom: () => FloatingSize
  /** The box at rest, in room px, whatever a flight is doing. */
  box: FloatingBox
  /** The box at `placement` with `size` (by default this surface's), in this room now. */
  boxFor: (placement: FloatingPlacement, size?: FloatingSize) => FloatingBox
  motion: FloatingMotionState
  /**
   * Goes on the surface, with the class `FLOATING_SURFACE_CLASS`: `data-phase`, `data-flight-face`,
   * and `style` with its place and motion values.
   */
  surfaceProps: {
    'data-phase': FloatingMotionState['phase']
    'data-flight-face': 'target' | undefined
    style: CSSProperties
  }
  /** Goes on the grip. The class `floating-grip` gives it its cursors. */
  grip: FloatingGripProps
  /**
   * Flies from `from` (a measured rectangle) to `to`, by default the place at rest with the height
   * the content has now. Then bobs, unless `bob` is false.
   */
  flyOut: (
    flight: FloatingFlightOptions & { from: FloatingClientRect; to?: FloatingBox; bob?: boolean },
  ) => void
  /** Flies from where it is onto `to` (a rectangle measured when called); stays there until the finish. */
  flyIn: (flight: FloatingFlightOptions & { to: FloatingClientRect }) => void
  /** A flight out ends now, at the place at rest (a press on the grip or a resize handle does this). */
  land: () => void
  /** Bobs where it is, for attention. Nothing under reduced motion or during a flight. */
  bob: () => void
  /** Every motion and drag stops, with no finish. */
  stop: () => void
}

const NO_SIZE: FloatingSize = Object.freeze({ width: 0, height: 0 })
/** If frames never come (a hidden tab), the flight goes on anyway. */
const TWO_FRAMES_FALLBACK_MS = 250

const sameSize = (a: FloatingSize, b: FloatingSize) => a.width === b.width && a.height === b.height

const sizeOf = (element: HTMLElement): FloatingSize => ({
  width: element.offsetWidth,
  height: element.offsetHeight,
})

/** The size a surface has with its written size taken off, synchronously and without a paint. */
function naturalSize(element: HTMLElement): FloatingSize {
  const { width, height } = element.style
  element.style.width = ''
  element.style.height = ''
  const size = sizeOf(element)
  element.style.width = width
  element.style.height = height
  return size
}

/** Runs `run` after two frames (the start is painted first); returns its cancel. */
function afterTwoFrames(win: Window, run: () => void): () => void {
  let done = false
  let frame = 0
  const go = () => {
    if (done) return
    done = true
    win.cancelAnimationFrame(frame)
    win.clearTimeout(fallback)
    run()
  }
  const fallback = win.setTimeout(go, TWO_FRAMES_FALLBACK_MS)
  frame = win.requestAnimationFrame(() => {
    frame = win.requestAnimationFrame(go)
  })
  return () => {
    done = true
    win.cancelAnimationFrame(frame)
    win.clearTimeout(fallback)
  }
}

export function useFloatingSurface<T extends HTMLElement = HTMLDivElement>(
  options: FloatingSurfaceOptions,
): FloatingSurface<T> {
  const { placement, marginPx = 12, snapPx = 24, overhang, gripEnabled = true } = options
  const [measuredRoom, setRoom] = useState(NO_SIZE)
  const room = options.room ?? measuredRoom
  const [measured, setMeasured] = useState(NO_SIZE)
  const [motion, setMotionState] = useState<FloatingMotionState>(FLOATING_IDLE)
  const motionNow = useRef(motion)
  const setMotion = (next: FloatingMotionState) => {
    motionNow.current = next
    setMotionState(next)
  }
  const follows = options.size === null
  const extent =
    options.size === null
      ? measured
      : typeof options.size === 'function'
        ? options.size(room)
        : options.size
  const box = floatingBox(room, placement, extent, marginPx, overhang)

  const roomElement = useRef<HTMLElement | null>(null)
  const surfaceElement = useRef<T | null>(null)
  const measureRoom = (): FloatingSize => {
    const element = roomElement.current
    return element ? sizeOf(element) : room
  }

  // The room and, when it follows them, the content; never the content's size during a flight.
  const roomObserver = useRef<ResizeObserver | null>(null)
  const roomRef = useCallback((element: HTMLElement | null) => {
    roomObserver.current?.disconnect()
    roomObserver.current = null
    roomElement.current = element
    if (!element) return
    const measure = () => {
      const next = sizeOf(element)
      setRoom((before) => (sameSize(before, next) ? before : next))
    }
    measure()
    const Observer = ownerWindow(element).ResizeObserver
    if (typeof Observer === 'undefined') return
    roomObserver.current = new Observer(measure)
    roomObserver.current.observe(element)
  }, [])
  const measureContent = useCallback(() => {
    const element = surfaceElement.current
    if (!element || isFloatingFlight(motionNow.current)) return
    const next = sizeOf(element)
    setMeasured((before) => (sameSize(before, next) ? before : next))
  }, [])
  // Motion's pending timers and frames.
  const pending = useRef(new Set<() => void>())
  const cancelPending = () => {
    for (const cancel of pending.current) cancel()
    pending.current.clear()
  }
  const later = (win: Window, run: () => void, ms: number) => {
    const timer = win.setTimeout(() => {
      pending.current.delete(cancel)
      run()
    }, ms)
    const cancel = () => win.clearTimeout(timer)
    pending.current.add(cancel)
  }

  // The settle: a dropped surface is at its new place at once, offset to where it was dropped, and
  // the offset transitions away.
  const stopSettle = useRef<(() => void) | null>(null)
  const settle = (element: T, dx: number, dy: number) => {
    stopSettle.current?.()
    if ((Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) || prefersFloatingReducedMotion(element)) {
      element.style.translate = ''
      return
    }
    const win = ownerWindow(element)
    const { style } = element
    style.transition = 'none'
    style.translate = `${dx}px ${dy}px`
    void element.offsetWidth
    style.transition = `translate ${FLOATING_MOTION}`
    style.translate = '0px 0px'
    const finish = () => {
      element.removeEventListener('transitionend', onEnd)
      win.clearTimeout(fallback)
      stopSettle.current = null
      style.translate = ''
      style.transition = ''
    }
    const onEnd = (event: TransitionEvent) => {
      if (event.target === element && event.propertyName === 'translate') finish()
    }
    element.addEventListener('transitionend', onEnd)
    const fallback = win.setTimeout(finish, FLOATING_MOTION_MS + FLOATING_FINISH_SLACK_MS)
    stopSettle.current = finish
  }
  // A drop whose place renders: settled after that render, where the box is already new.
  const settleAfterRender = useRef<{ left: number; top: number } | null>(null)
  useLayoutEffect(() => {
    const at = settleAfterRender.current
    const element = surfaceElement.current
    if (!at || !element) return
    settleAfterRender.current = null
    settle(element, at.left - box.left, at.top - box.top)
  })

  const drag = useRef<{
    pointerId: number
    x: number
    y: number
    /** Its place at rest, what the `translate` is measured from. */
    base: { left: number; top: number }
    /** Where the press found it (a press during a settle takes it where it is). */
    start: { left: number; top: number }
    grip: HTMLElement
    moved: boolean
  } | null>(null)
  const endDrag = () => {
    drag.current?.grip.classList.remove('is-dragging')
    drag.current = null
  }

  const surfaceObserver = useRef<ResizeObserver | null>(null)
  const surfaceRef = useCallback(
    (element: T | null) => {
      surfaceObserver.current?.disconnect()
      surfaceObserver.current = null
      if (!element) {
        // Gone mid-drag or mid-settle: no pointer or transition event will end them now.
        if (drag.current) {
          drag.current.grip.classList.remove('is-dragging')
          drag.current = null
          if (surfaceElement.current) surfaceElement.current.style.translate = ''
        }
        stopSettle.current?.()
        settleAfterRender.current = null
      }
      surfaceElement.current = element
      if (!element || !follows) return
      measureContent()
      const Observer = ownerWindow(element).ResizeObserver
      if (typeof Observer === 'undefined') return
      surfaceObserver.current = new Observer(measureContent)
      surfaceObserver.current.observe(element)
    },
    [follows, measureContent],
  )

  // The flying target's corner radius, from `flyOut` or `flyIn`.
  const radiusRef = useRef<number | undefined>(undefined)
  const flightEnd = useRef<{ onFinish?: (() => void) | undefined; bob: boolean } | null>(null)
  const startBob = (element: HTMLElement) => {
    setMotion({ phase: 'bob' })
    later(ownerWindow(element), () => setMotion(FLOATING_IDLE), FLOATING_BOB_MS)
  }
  /** The flight ended: its finish first, so a caller's state and the rest come in one render. */
  const finishFlight = () => {
    const end = flightEnd.current
    const element = surfaceElement.current
    flightEnd.current = null
    cancelPending()
    end?.onFinish?.()
    motionNow.current = FLOATING_IDLE
    if (end?.bob && element) startBob(element)
    else setMotion(FLOATING_IDLE)
    if (follows) measureContent()
  }
  const stop = () => {
    cancelPending()
    flightEnd.current = null
    stopSettle.current?.()
    settleAfterRender.current = null
    if (drag.current) {
      endDrag()
      if (surfaceElement.current) surfaceElement.current.style.translate = ''
    }
    setMotion(FLOATING_IDLE)
  }
  useEffect(
    () => () => {
      cancelPending()
      stopSettle.current?.()
    },
    [],
  )

  const runFrames = (element: T, frames: FloatingMotionState[]) => {
    const win = ownerWindow(element)
    const finishing = () => later(win, finishFlight, FLOATING_MOTION_MS + FLOATING_FINISH_SLACK_MS)
    setMotion(frames[0]!)
    if (frames.length === 1) {
      finishing()
      return
    }
    // Two frames: the start is painted before the transition's end is set.
    pending.current.add(
      afterTwoFrames(win, () => {
        setMotion(frames[1]!)
        finishing()
      }),
    )
  }

  const boxFor = (at: FloatingPlacement, size?: FloatingSize) =>
    floatingBox(measureRoom(), at, size ?? extent, marginPx, overhang)
  const roomOrigin = () => roomElement.current?.getBoundingClientRect() ?? { left: 0, top: 0 }

  const flyOut: FloatingSurface<T>['flyOut'] = ({
    from,
    to,
    targetRadius,
    bob = true,
    onFinish,
  }) => {
    const element = surfaceElement.current
    stop()
    if (!element || prefersFloatingReducedMotion(element)) {
      onFinish?.()
      return
    }
    radiusRef.current = targetRadius
    flightEnd.current = { onFinish, bob }
    const end = to ?? boxFor(placement, follows ? naturalSize(element) : undefined)
    runFrames(element, flightOutFrames(boxInRoom(from, roomOrigin()), end))
  }
  const flyIn: FloatingSurface<T>['flyIn'] = ({ to, targetRadius, onFinish }) => {
    const element = surfaceElement.current
    const inFlight = isFloatingFlight(motionNow.current)
    stop()
    if (!element || prefersFloatingReducedMotion(element)) {
      onFinish?.()
      return
    }
    radiusRef.current = targetRadius
    flightEnd.current = { onFinish, bob: false }
    const current =
      follows && !inFlight ? { left: box.left, top: box.top, ...sizeOf(element) } : null
    runFrames(element, flightInFrames(boxInRoom(to, roomOrigin()), current))
  }
  const land = () => {
    const now = motionNow.current
    if (isFloatingFlight(now) && now.direction === 'out') finishFlight()
  }
  const bob = () => {
    const element = surfaceElement.current
    if (!element || isFloatingFlight(motionNow.current) || prefersFloatingReducedMotion(element))
      return
    cancelPending()
    setMotion(FLOATING_IDLE)
    const win = ownerWindow(element)
    const frame = win.requestAnimationFrame(() => {
      pending.current.delete(cancel)
      startBob(element)
    })
    const cancel = () => win.cancelAnimationFrame(frame)
    pending.current.add(cancel)
  }

  const dragged = (event: { clientX: number; clientY: number }) => {
    const pressed = drag.current!
    return floatingDraggedTopLeft(
      room,
      extent,
      pressed.start,
      { x: event.clientX - pressed.x, y: event.clientY - pressed.y },
      marginPx,
      overhang,
    )
  }
  /** The drag was taken away (not a drop): back to where it rests. */
  const abandonDrag = (event: ReactPointerEvent<HTMLElement>) => {
    const element = surfaceElement.current
    if (drag.current?.pointerId !== event.pointerId) return
    endDrag()
    if (!element) return
    const offset = parseTranslate(element.style.translate)
    settle(element, offset.x, offset.y)
  }
  const grip: FloatingGripProps = {
    onPointerDown: (event) => {
      if (!gripEnabled || event.button !== 0 || drag.current?.grip.isConnected) return
      const ignore = options.ignoreGrip ?? isFloatingGripInteractive
      if (ignore(event.target)) return
      const element = surfaceElement.current
      const now = motionNow.current
      if (!element || (isFloatingFlight(now) && now.direction === 'in')) return
      event.preventDefault()
      // A drag whose grip left the document never heard its end: this press replaces it.
      if (drag.current) {
        endDrag()
        element.style.translate = ''
      }
      land()
      // Taken mid-settle: from where it is on screen.
      const offset = stopSettle.current
        ? parseTranslate(ownerWindow(element).getComputedStyle(element).translate)
        : { x: 0, y: 0 }
      stopSettle.current?.()
      if (offset.x || offset.y) element.style.translate = `${offset.x}px ${offset.y}px`
      drag.current = {
        pointerId: event.pointerId,
        x: event.clientX,
        y: event.clientY,
        base: { left: box.left, top: box.top },
        start: { left: box.left + offset.x, top: box.top + offset.y },
        grip: event.currentTarget,
        moved: false,
      }
      event.currentTarget.setPointerCapture(event.pointerId)
      event.currentTarget.classList.add('is-dragging')
    },
    onPointerMove: (event) => {
      const pressed = drag.current
      const element = surfaceElement.current
      if (!pressed || pressed.pointerId !== event.pointerId || !element) return
      const at = dragged(event)
      pressed.moved = true
      element.style.translate = `${at.left - pressed.base.left}px ${at.top - pressed.base.top}px`
    },
    onPointerUp: (event) => {
      const pressed = drag.current
      const element = surfaceElement.current
      if (!pressed || pressed.pointerId !== event.pointerId) return
      const at = pressed.moved ? dragged(event) : pressed.start
      endDrag()
      if (event.currentTarget.hasPointerCapture(event.pointerId))
        event.currentTarget.releasePointerCapture(event.pointerId)
      if (!element) return
      if (!pressed.moved) {
        settle(element, at.left - pressed.base.left, at.top - pressed.base.top)
        return
      }
      const next = floatingDropPlacement(room, at, extent, snapPx, marginPx, overhang)
      if (options.onPlace(next)) settleAfterRender.current = at
      else settle(element, at.left - pressed.base.left, at.top - pressed.base.top)
    },
    onPointerCancel: abandonDrag,
    onLostPointerCapture: abandonDrag,
  }

  const flying = isFloatingFlight(motion)
  const shown = flying ? motion.box : box
  const sized = flying || !follows
  const unmeasured = !flying && (!room.width || (follows && !measured.width))
  const style = {
    left: shown.left,
    top: shown.top,
    ...(sized && { width: shown.width, height: shown.height }),
    ...(unmeasured && { visibility: 'hidden' as const }),
    '--floating-motion': FLOATING_MOTION,
    '--floating-bob': FLOATING_BOB,
    ...(flying &&
      radiusRef.current !== undefined && {
        '--floating-flight-radius': `${radiusRef.current}px`,
      }),
  } as CSSProperties
  return {
    roomRef,
    surfaceRef,
    room,
    measureRoom,
    box,
    boxFor,
    motion,
    surfaceProps: {
      'data-phase': motion.phase,
      'data-flight-face': flying && motion.face === 'target' ? 'target' : undefined,
      style,
    },
    grip,
    flyOut,
    flyIn,
    land,
    bob,
    stop,
  }
}
