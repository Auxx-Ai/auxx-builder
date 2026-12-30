/**
 * The pointer of a Navigator picture (PDF Navigator plan, N8), shared by the PDF's
 * (`navigator-picture.tsx`) and the board's (`board/sidebar/navigator-section.tsx`): a drag of the
 * rectangle pans; a press outside it centres the view there and goes on as a drag; the wheel zooms
 * about the point under the pointer; a double-click fits. What each step does to the camera is the
 * caller's (`NavigatorSteps`); this module holds only the gestures and the rectangle's placement.
 */
import { type PointerEvent as ReactPointerEvent, useEffect, useRef } from 'react'
import type { PdfCamera } from '../workspace/contracts'
import {
  isInNavigatorRect,
  type NavigatorPoint,
  type NavigatorRect,
  navigatorPointAt,
  navigatorWheelDeltaPx,
} from './navigator'

/** The rectangle's element placed at `rect` (picture fractions); hidden without one. */
export function placeNavigatorRect(element: HTMLElement, rect: NavigatorRect | null) {
  if (!rect) {
    element.style.display = 'none'
    return
  }
  element.style.display = ''
  element.style.left = `${rect.x * 100}%`
  element.style.top = `${rect.y * 100}%`
  element.style.width = `${rect.width * 100}%`
  element.style.height = `${rect.height * 100}%`
}

/** What a Navigator's gestures do to the camera, read afresh at each event. */
interface NavigatorSteps {
  /** The camera the tab shows now: its live one, else the saved one. */
  cameraNow(): PdfCamera
  /** The rectangle the view shows with `camera`, in picture fractions (null: none). */
  rectOf(camera: PdfCamera): NavigatorRect | null
  /** `camera` centred on `point`. */
  center(camera: PdfCamera, point: NavigatorPoint): PdfCamera
  /** `start` panned by a drag of `delta` (picture fractions). */
  drag(start: PdfCamera, delta: NavigatorPoint): PdfCamera
  /** `camera` zoomed by a wheel step of `deltaY` px about `point`. */
  zoom(camera: PdfCamera, point: NavigatorPoint, deltaY: number): PdfCamera
  /** The fitted camera of a double-click (null: nothing to fit). */
  fit(): PdfCamera | null
  /** The height of the view the camera shows, CSS px (the wheel's page step). */
  viewportHeight(): number
  /** Hands a camera to the app. */
  emit(camera: PdfCamera): void
}

/**
 * The picture's ref and pointer handlers for `steps`. The wheel is taken on the element so neither
 * the view nor the panel around the picture scrolls.
 */
export function useNavigatorPointer(steps: NavigatorSteps) {
  const pictureRef = useRef<HTMLDivElement>(null)
  const latest = useRef(steps)
  latest.current = steps
  const pointAt = (event: { clientX: number; clientY: number }): NavigatorPoint =>
    navigatorPointAt(pictureRef.current!.getBoundingClientRect(), {
      x: event.clientX,
      y: event.clientY,
    })

  // A drag: the camera at the press (after a press outside centred the view) and where it was.
  const drag = useRef<{ pointerId: number; start: PdfCamera; from: NavigatorPoint } | null>(null)
  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || drag.current) return
    // Keeps the focus where it is (the canvas keeps its keys) and selects no text.
    event.preventDefault()
    const step = latest.current
    const point = pointAt(event)
    let start = step.cameraNow()
    if (!isInNavigatorRect(step.rectOf(start), point)) {
      start = step.center(start, point)
      step.emit(start)
    }
    drag.current = { pointerId: event.pointerId, start, from: point }
    event.currentTarget.setPointerCapture(event.pointerId)
  }
  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const pressed = drag.current
    if (!pressed || pressed.pointerId !== event.pointerId) return
    const point = pointAt(event)
    const step = latest.current
    step.emit(
      step.drag(pressed.start, { x: point.x - pressed.from.x, y: point.y - pressed.from.y }),
    )
  }
  const onPointerEnd = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (drag.current?.pointerId !== event.pointerId) return
    drag.current = null
    if (event.currentTarget.hasPointerCapture(event.pointerId))
      event.currentTarget.releasePointerCapture(event.pointerId)
  }
  const onDoubleClick = () => {
    const step = latest.current
    const next = step.fit()
    if (next) step.emit(next)
  }

  useEffect(() => {
    const element = pictureRef.current
    if (!element) return
    const wheel = (event: WheelEvent) => {
      event.preventDefault()
      event.stopPropagation()
      const step = latest.current
      const deltaY = navigatorWheelDeltaPx(event, step.viewportHeight())
      if (deltaY === 0) return
      step.emit(step.zoom(step.cameraNow(), pointAt(event), deltaY))
    }
    element.addEventListener('wheel', wheel, { passive: false })
    return () => element.removeEventListener('wheel', wheel)
  }, [])

  return {
    pictureRef,
    handlers: {
      onPointerDown,
      onPointerMove,
      onPointerUp: onPointerEnd,
      onPointerCancel: onPointerEnd,
      onLostPointerCapture: onPointerEnd,
      onDoubleClick,
    },
  }
}
