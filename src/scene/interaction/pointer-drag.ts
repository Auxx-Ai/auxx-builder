import { dragThresholdPx } from '../../config/editor-policy'
import type { Point2 } from '../../geometry/vec2'

/**
 * One pointer-drag helper for every press that may become a drag (`RF-SCN-5`): where the press
 * went down, the threshold it must travel past (latched once passed), the guarded release of a
 * pointer capture and the click that a finished drag swallows. Framework-free, so the canvas
 * listener factories (`grab-drag`, `section-drag`, `viewport-interactions`, …) and the React
 * handlers (`useRef` of a press) use the same code.
 *
 * Sites differ on purpose in two ways, kept as options of `DragThreshold`: whether a finger's
 * press takes the touch threshold, and whether travel equal to the threshold already counts.
 * Which button starts a press, modifier keys and which element captures stay at each site.
 */

/** How far a press travels before it is a drag. */
export interface DragThreshold {
  /** Mouse or pen distance in screen pixels (`DRAG_START_PX`). */
  readonly px: number
  /**
   * A finger's press takes the touch threshold when it is larger (`dragThresholdPx`). Off where the
   * site refuses touch presses or never raised it for a finger.
   */
  readonly touch?: boolean
  /** Travel equal to `px` already counts (`>=`); by default only travel beyond it (`>`). */
  readonly inclusive?: boolean
}

/** The client (screen) point of a pointer or mouse event. */
export const clientPoint = (event: {
  readonly clientX: number
  readonly clientY: number
}): Point2 => ({
  x: event.clientX,
  y: event.clientY,
})

/** The threshold in pixels for a press of `pointerType`. */
export const thresholdPx = (threshold: DragThreshold, pointerType: string | undefined): number =>
  threshold.touch ? dragThresholdPx(pointerType, threshold.px) : threshold.px

/** True when the pointer at `to` has travelled past the threshold from the press at `from`. */
export function beyondDragThreshold(
  from: Point2,
  to: Point2,
  threshold: DragThreshold,
  pointerType?: string,
): boolean {
  const travel = Math.hypot(to.x - from.x, to.y - from.y),
    limit = thresholdPx(threshold, pointerType)
  return threshold.inclusive ? travel >= limit : travel > limit
}

/** A press that may become a drag. */
export interface DragPress {
  /** The pointer of the press: only its moves and release belong to the drag. */
  readonly pointer: number
  readonly pointerType: string
  /** Where the press went down, in the coordinates the site measures travel in (client by default). */
  readonly screen: Point2
  /** Latched once the pointer travelled past the threshold. */
  moved: boolean
}

/** The fields of a pointer event a press reads. */
export interface PressEvent {
  readonly pointerId: number
  readonly pointerType?: string
  readonly clientX: number
  readonly clientY: number
}

/**
 * A new press from `event`, with the site's own fields (`extra`) beside the press fields. `at` is
 * the point travel is measured from: the client point unless the site measures in canvas-local
 * pixels.
 */
export function startPress<T extends object>(
  event: PressEvent,
  extra: T,
  at: Point2 = clientPoint(event),
): DragPress & T {
  return {
    ...extra,
    pointer: event.pointerId,
    pointerType: event.pointerType ?? 'mouse',
    screen: { x: at.x, y: at.y },
    moved: false,
  }
}

/**
 * Latches `press.moved` once the pointer at `to` travelled past the threshold and returns it.
 * `pointerType` defaults to the press's.
 */
export function trackPress(
  press: DragPress,
  to: Point2,
  threshold: DragThreshold,
  pointerType: string | undefined = press.pointerType,
): boolean {
  press.moved ||= beyondDragThreshold(press.screen, to, threshold, pointerType)
  return press.moved
}

/** The element side of a pointer capture. */
export interface CaptureTarget {
  hasPointerCapture?(pointerId: number): boolean
  releasePointerCapture(pointerId: number): void
}

/** Keeps the moves and the release of `pointerId` coming to `target` while it is pressed. */
export function capturePointer(
  target: { setPointerCapture(pointerId: number): void },
  pointerId: number,
): void {
  target.setPointerCapture(pointerId)
}

/** Releases `pointerId` from `target` when it holds the capture (a no-op otherwise). */
export function releaseCapture(target: CaptureTarget | null | undefined, pointerId: number): void {
  if (target?.hasPointerCapture?.(pointerId)) target.releasePointerCapture(pointerId)
}

/** The click that follows a finished drag: armed at the release, taken once by the click. */
export function createClickLatch() {
  let armed = false
  return {
    arm(): void {
      armed = true
    },
    clear(): void {
      armed = false
    },
    /** True once after `arm`. */
    take(): boolean {
      const taken = armed
      armed = false
      return taken
    },
  }
}
