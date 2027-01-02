import { isElement, isHTMLElement, isInputLike, isNode } from '../app-windows/dom-guards'
import { ownerDocument, ownerWindow } from '../app-windows/owner'
import { listenAppWindows } from '../app-windows/listen'
import { useThree } from '@react-three/fiber'
import { useEffect, useRef } from 'react'
import { type Camera, Vector3 } from 'three'
import type { Point2 } from '../geometry/vec2'
import { releaseCapture } from './interaction/pointer-drag'
import { installTouchNavigation } from './interaction/touch-navigation'
import { canvasMap } from './canvas-map'

/**
 * Pan and zoom of an orthographic camera on a canvas: Space or middle-button drag (or the Pan
 * tool) pans, Ctrl/⌘-wheel (at the pointer, as the PDF page view) and a two-finger pinch zoom, the
 * camera moving directly on every step.
 * Moved verbatim from the plan/sheet branch of `CameraControls` (PDF editor, `P1-e`), which installs
 * it with its orbit drag as the extension; the PDF page view uses it through `useOrthoPanZoom`.
 */

/** A drag the host starts instead of a pan (the Isometric orbit in `CameraControls`). */
export interface OrthoDragExtension {
  /** Whether a press with one pointer starts this drag (`space`: Space is held). */
  starts(event: PointerEvent, space: boolean): boolean
  /** Whether this drag runs. */
  active(): boolean
  begin(): void
  /** One step by the screen distance the pointer moved. */
  step(dx: number, dy: number): void
  /** Ends a running drag (no-op otherwise). */
  end(): void
  /** Whether an ⌥-wheel runs this drag in the two-finger pan mode (`plainWheelPans`). */
  wheelStarts?(): boolean
  /** The resting cursor the drag asks for, if any (`space`: Space is held). */
  idleCursor(space: boolean): string | undefined
}

/**
 * What a pan and zoom installation reads and writes. Functions are read on every event; plain
 * values are fixed for the installation (reinstall when they change).
 */
/** What a pan reads of the camera: its axes (`matrix`) and its zoom (px per world unit). */
export interface OrthoPanCamera {
  matrix: { elements: ArrayLike<number> }
  zoom: number
}

export interface OrthoPanZoomBinding {
  camera: OrthoPanCamera
  /** Whether input moves the camera now. */
  enabled(): boolean
  /** The Pan tool: a primary drag pans. */
  panMode: boolean
  /** The cursor at rest outside pan and the extension's drag. */
  idleCursor: string
  /** The live zoom a wheel or pinch step multiplies. */
  zoom(): number
  /** Whether the view zooms at all. */
  canZoom(): boolean
  clampZoom(zoom: number): number
  /** A zoom step to a value other than the live one. */
  setZoom(zoom: number): void
  /** A zoom at a point (client px) the host places itself; absent: `panBy` with `setZoom`. */
  zoomAt?(zoom: number, client: { x: number; y: number }): void
  /** A pinch gesture ended. */
  zoomGestureEnded(): void
  /** One pan step in world units. */
  panBy(delta: Vector3): void
  /** A wheel zoom at the pointer panned the camera (`panBy`) with its zoom step. */
  zoomPanned?(): void
  /** A pan ended that moved the camera. */
  panEnded(): void
  /** The camera moved: matrices and a frame. */
  changed(): void
  /** A pan or extension drag starts or steps: an animation in flight ends. */
  interrupt(): void
  /** A wheel without Ctrl/⌘; true takes it (scrolls something else). */
  onOrdinaryWheel?(deltaY: number): boolean
  /** A wheel without Ctrl/⌘ zooms as one with it (the Mouse wheel preference). */
  plainWheelZooms?(): boolean
  /**
   * A wheel without Ctrl/⌘ pans (both axes), and with ⌥ runs the drag extension (the Isometric
   * orbit): the two-finger trackpad mode (prototype, November 19).
   */
  plainWheelPans?(): boolean
  drag?: OrthoDragExtension
}

/** The world pan for a pointer move of (`dx`, `dy`) pixels with the camera's axes and zoom. */
export function orthoPanDelta(
  camera: { matrix: { elements: ArrayLike<number> }; zoom: number },
  dx: number,
  dy: number,
): Vector3 {
  const elements = camera.matrix.elements
  return new Vector3(elements[0], elements[1], elements[2])
    .multiplyScalar(-dx / camera.zoom)
    .add(new Vector3(elements[4], elements[5], elements[6]).multiplyScalar(dy / camera.zoom))
}

/** Quiet time (ms) that ends a wheel gesture, momentum included. */
export const WHEEL_GESTURE_QUIET_MS = 150
/** Events closer than this (ms) with shrinking deltas are a momentum tail, kept on its kind. */
export const WHEEL_MOMENTUM_GAP_MS = 60
/** Px per line for a line-mode wheel (`deltaMode` 1), as the PDF views. */
const WHEEL_LINE_PX = 16

/** The zoom one wheel step of `deltaY` leads to from `zoom` (before clamping). */
export function wheelZoom(zoom: number, deltaY: number): number {
  return zoom * Math.exp(-deltaY * 0.002)
}

/**
 * The world pan that keeps the point under a pointer (`dx`, `dy`) px from the screen centre (y down)
 * in place when the camera's zoom (px per world unit) goes from `from` to `to`.
 */
export function zoomAtPointerPan(
  matrix: { elements: ArrayLike<number> },
  from: number,
  to: number,
  dx: number,
  dy: number,
): Vector3 {
  const factor = 1 / from - 1 / to
  const elements = matrix.elements
  return new Vector3(elements[0], elements[1], elements[2])
    .multiplyScalar(dx * factor)
    .add(new Vector3(elements[4], elements[5], elements[6]).multiplyScalar(-dy * factor))
}

/** Per canvas, whether its installed pan or extension drag would take a press (`down`'s rule). */
const navigationPressRules = canvasMap<(event: PointerEvent) => boolean>()

/**
 * Whether `event` is a navigation press for the pan installed on `canvas`: a middle-button press,
 * any mouse press while Space is held, one the Pan or Orbit tool takes, or Shift+Space orbit. A
 * listener that sees presses on the canvas before the pan (a capture listener of its own) leaves
 * these alone. A finger never: touch navigation has its own rules.
 */
export function takesNavigationPress(event: PointerEvent, canvas: HTMLCanvasElement): boolean {
  if (event.pointerType === 'touch') return false
  const takes = navigationPressRules.get(canvas)
  return takes ? takes(event) : event.button === 1 || canvas.dataset.spacePan === 'true'
}

/**
 * Whether the view under `canvas` is being navigated: Space held (`data-space-pan`), a pan or
 * orbit drag (`data-scene-pan`), or a trackpad-scroll pan or orbit (`data-wheel-pan`). Hover on
 * DOM hit targets over the canvas waits meanwhile: they slide under a still cursor.
 */
export function canvasNavigating(canvas: HTMLElement): boolean {
  const { spacePan, scenePan, wheelPan } = canvas.dataset
  return spacePan === 'true' || scenePan === 'true' || wheelPan === 'true'
}

/**
 * A tool's DOM layer over the canvas shows the pan's cursor (grab while Space is held, grabbing
 * while a pan drags), as the canvas does without the layer, and its own `rest` cursor otherwise.
 * Follows the canvas's `data-space-pan`, `data-scene-pan` and cursor; returns the disposer.
 */
export function followPanCursor(
  layer: HTMLElement,
  canvas: HTMLCanvasElement,
  rest: string,
): () => void {
  const update = () => {
    const navigating = canvas.dataset.spacePan === 'true' || canvas.dataset.scenePan === 'true'
    layer.style.cursor = (navigating && canvas.style.cursor) || rest
  }
  update()
  // The canvas's own window: a canvas in a tile window (listenAppWindows' rule).
  const observer = new (ownerWindow(canvas).MutationObserver)(update)
  observer.observe(canvas, {
    attributes: true,
    attributeFilter: ['data-space-pan', 'data-scene-pan', 'style'],
  })
  return () => observer.disconnect()
}

/**
 * Installs pointer, key, touch and blur listeners on `canvas` and `window`. The wheel is left to
 * the host, which forwards it to `wheel` (it listens on the canvas's parent; see `CameraControls`).
 */
export function installOrthoPanZoom(
  canvas: HTMLCanvasElement,
  binding: OrthoPanZoomBinding,
): { wheel(event: WheelEvent): void; dispose(): void } {
  const { camera, panMode, drag } = binding
  const pointers = new Map<number, { x: number; y: number }>()
  let space = false
  let gesture: { x: number; y: number; distance: number } | null = null
  let panning = false
  let pinched = false
  let panned = false
  // The host learns of a pan gesture when it ends (not after a click with the Pan tool).
  const endPan = () => {
    if (panned) binding.panEnded()
    panned = false
  }
  // Live zoom step: the host moves the camera now and may report after the gesture. With a pointer
  // (client px) the point under it stays put; without one the screen centre does.
  const zoomTo = (next: number, pointer?: { x: number; y: number }) => {
    const from = binding.zoom()
    if (next === from) return
    if (pointer && binding.zoomAt) return binding.zoomAt(next, pointer)
    if (pointer) {
      const bounds = canvas.getBoundingClientRect()
      const dx = pointer.x - (bounds.left + bounds.width / 2)
      const dy = pointer.y - (bounds.top + bounds.height / 2)
      binding.panBy(
        zoomAtPointerPan(camera.matrix, camera.zoom, (camera.zoom * next) / from, dx, dy),
      )
      binding.zoomPanned?.()
    }
    binding.setZoom(next)
  }
  const cursor = () => {
    canvas.style.cursor =
      panning || drag?.active()
        ? 'grabbing'
        : (drag?.idleCursor(space) ?? (panMode || space ? 'grab' : binding.idleCursor))
  }
  cursor()
  const textTarget = (event: KeyboardEvent) =>
    isHTMLElement(event.target) &&
    !!event.target.closest('input,textarea,select,[contenteditable=true],[role=switch]')
  const keyDown = (event: KeyboardEvent) => {
    if (
      binding.enabled() &&
      // A canvas not drawn (its app kept mounted and hidden) leaves Space to the app shown.
      canvas.getClientRects().length > 0 &&
      event.code === 'Space' &&
      !textTarget(event) &&
      !ownerDocument(event).querySelector('[role=dialog], [data-state="open"][role=menu]')
    ) {
      if (!event.repeat) canvas.dataset.spacePanUsed = 'false'
      space = true
      canvas.dataset.spacePan = 'true'
      cursor()
      event.preventDefault()
    }
  }
  const keyUp = (event: KeyboardEvent) => {
    if (event.code === 'Space') {
      space = false
      canvas.dataset.spacePan = 'false'
      cursor()
    }
  }
  const centroid = () => {
    const values = [...pointers.values()],
      a = values[0],
      b = values[1]
    return {
      x: values.reduce((s, p) => s + p.x, 0) / values.length,
      y: values.reduce((s, p) => s + p.y, 0) / values.length,
      distance: b ? Math.hypot(a.x - b.x, a.y - b.y) : 0,
    }
  }
  // A press `down` would take with one pointer down (`takesNavigationPress`).
  navigationPressRules.set(
    canvas,
    (event) =>
      binding.enabled() &&
      (event.button === 1 ||
        space ||
        (panMode && event.button === 0) ||
        (!!drag && drag.starts(event, space))),
  )
  const down = (event: PointerEvent) => {
    if (!binding.enabled()) return
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY })
    // The extension's drag (the Isometric orbit) takes a press of one pointer it accepts. A second
    // pointer turns the gesture into pan and pinch.
    const dragging = !!drag && pointers.size === 1 && drag.starts(event, space)
    panning = !dragging && (event.button === 1 || space || panMode || pointers.size > 1)
    if (dragging || panning) binding.interrupt()
    if (dragging) drag.begin()
    else drag?.end()
    canvas.dataset.scenePan = String(panning || dragging)
    cursor()
    gesture = centroid()
    if (panning || dragging) {
      event.preventDefault()
      canvas.setPointerCapture(event.pointerId)
    }
  }
  const move = (event: PointerEvent) => {
    if (!binding.enabled() || !pointers.has(event.pointerId)) return
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY })
    if (drag?.active() && gesture) {
      if (space) canvas.dataset.spacePanUsed = 'true'
      binding.interrupt()
      const next = centroid()
      drag.step(next.x - gesture.x, next.y - gesture.y)
      gesture = next
      // DOM grips project in useFrame before the renderer updates camera matrices.
      binding.changed()
      event.preventDefault()
      return
    }
    if (!panning || !gesture) return
    if (space) canvas.dataset.spacePanUsed = 'true'
    binding.interrupt()
    panned = true
    const next = centroid()
    binding.panBy(orthoPanDelta(camera, next.x - gesture.x, next.y - gesture.y))
    if (next.distance && gesture.distance && binding.canZoom()) {
      pinched = true
      // Between the two fingers, so what they hold stays under them.
      zoomTo(binding.clampZoom((binding.zoom() * next.distance) / gesture.distance), next)
    }
    gesture = next
    // DOM grips project in useFrame before the renderer updates camera matrices.
    binding.changed()
    event.preventDefault()
  }
  const up = (event: PointerEvent) => {
    pointers.delete(event.pointerId)
    gesture = pointers.size ? centroid() : null
    if (!pointers.size) {
      panning = false
      endPan()
      drag?.end()
      if (pinched) binding.zoomGestureEnded()
      pinched = false
      cursor()
      setTimeout(() => {
        canvas.dataset.scenePan = 'false'
      }, 0)
    }
  }
  // The modifiers held choose each wheel event's kind (pan, ⌥ orbit, ⌘ zoom; a pinch, Ctrl, always
  // zooms). A change of kind waits only while the old gesture's momentum tail runs: events close
  // together with shrinking deltas. A pause, or steady or growing deltas (fingers on the pad),
  // switch.
  let wheelKind: 'pan' | 'orbit' | 'zoom' | null = null
  let wheelQuiet: ReturnType<typeof setTimeout> | undefined
  let wheelLast = { time: 0, size: 0 }
  // `data-wheel-pan`: a wheel pan or orbit runs (not a wheel zoom), until its quiet time ends it.
  // Apart from `data-scene-pan`, which also sets the overlay cursor and cancels marquees.
  const endWheelGesture = () => {
    canvas.dataset.wheelPan = 'false'
    if (wheelKind === 'pan') endPan()
    else if (wheelKind === 'orbit') drag?.end()
    else if (wheelKind === 'zoom') binding.zoomGestureEnded()
    wheelKind = null
    wheelQuiet = undefined
  }
  const panWheel = (event: WheelEvent): boolean => {
    const wanted: 'pan' | 'orbit' | 'zoom' =
      event.ctrlKey || event.metaKey
        ? 'zoom'
        : event.altKey && drag?.wheelStarts?.()
          ? 'orbit'
          : 'pan'
    const size = Math.hypot(event.deltaX, event.deltaY)
    // A tail shrinks event by event down to 1 px steps; fingers on the pad hold or grow their
    // deltas, so an equal step above 1 px is a live gesture and switches at once.
    const momentum =
      event.timeStamp - wheelLast.time < WHEEL_MOMENTUM_GAP_MS &&
      (size < wheelLast.size || (size === wheelLast.size && size <= 1))
    wheelLast = { time: event.timeStamp, size }
    const kind = wheelKind && !event.ctrlKey && momentum ? wheelKind : wanted
    if (wheelKind && wheelKind !== kind) endWheelGesture()
    clearTimeout(wheelQuiet)
    wheelQuiet = setTimeout(endWheelGesture, WHEEL_GESTURE_QUIET_MS)
    event.preventDefault()
    if (!binding.enabled()) return true
    if (kind === 'zoom') {
      wheelKind = 'zoom'
      if (!binding.canZoom()) return true
      zoomTo(binding.clampZoom(wheelZoom(binding.zoom(), event.deltaY)), {
        x: event.clientX,
        y: event.clientY,
      })
      return true
    }
    const unit =
      event.deltaMode === 1 ? WHEEL_LINE_PX : event.deltaMode === 2 ? canvas.clientHeight : 1
    let dx = event.deltaX * unit
    let dy = event.deltaY * unit
    // A mouse wheel with Shift scrolls sideways (macOS already swaps the axes; others do not).
    if (event.shiftKey && dx === 0) [dx, dy] = [dy, 0]
    binding.interrupt()
    if (kind === 'orbit' && drag) {
      if (wheelKind !== 'orbit') drag.begin()
      wheelKind = 'orbit'
      drag.step(-dx, -dy)
      canvas.dataset.wheelPan = 'true'
    } else {
      wheelKind = 'pan'
      panned = true
      // Content follows the fingers: a scroll of (dx, dy) is a drag of (-dx, -dy).
      binding.panBy(orthoPanDelta(camera, -dx, -dy))
      canvas.dataset.wheelPan = 'true'
    }
    binding.changed()
    return true
  }
  const wheel = (event: WheelEvent) => {
    if (binding.plainWheelPans?.() && panWheel(event)) return
    if (event.ctrlKey || event.metaKey || binding.plainWheelZooms?.()) {
      event.preventDefault()
      if (!binding.enabled()) return
      if (!binding.canZoom()) return
      zoomTo(binding.clampZoom(wheelZoom(binding.zoom(), event.deltaY)), {
        x: event.clientX,
        y: event.clientY,
      })
    } else if (binding.onOrdinaryWheel?.(event.deltaY)) event.preventDefault()
  }
  const blur = () => {
    space = false
    canvas.dataset.spacePan = 'false'
    canvas.dataset.scenePan = 'false'
    canvas.dataset.wheelPan = 'false'
    for (const id of pointers.keys()) releaseCapture(canvas, id)
    pointers.clear()
    gesture = null
    panning = false
    endPan()
    drag?.end()
    canvas.style.cursor = ''
  }
  const listening = new AbortController()
  const { signal } = listening
  listenAppWindows('window', 'keydown', keyDown, { signal })
  listenAppWindows('window', 'keyup', keyUp, { signal })
  listenAppWindows('window', 'blur', blur, { signal })
  const removeTouchNavigation = installTouchNavigation(canvas, (event) => {
    if (event.type === 'pointerdown') down(event)
    else if (event.type === 'pointermove') move(event)
    else up(event)
  })
  const mouseDown = (event: PointerEvent) => {
    if (event.pointerType !== 'touch') down(event)
  }
  const mouseMove = (event: PointerEvent) => {
    if (event.pointerType !== 'touch') move(event)
  }
  const mouseUp = (event: PointerEvent) => {
    if (event.pointerType !== 'touch') up(event)
  }
  // The DOM overlays over the canvas (`useDomOverlay`: section markers, scope boxes, grips, tool
  // layers) lie in its parent, so a press on one never reaches the canvas. A navigation press there
  // navigates as one on the canvas does: taken in the parent's capture phase, before any overlay
  // sees it, and started here (`down` captures the pointer on the canvas, so the moves and the
  // release reach the pan). A text field keeps its presses.
  const host = canvas.parentElement
  const overlayDown = (event: PointerEvent) => {
    if (event.target === canvas || !isNode(event.target) || !host?.contains(event.target)) return
    // A shared design's page navigates with every drag, and its section box is still cut by its faces.
    if (
      event.button === 0 &&
      isElement(event.target) &&
      event.target.closest('main[data-shared-view] .section-box-overlay')
    )
      return
    if (isInputLike(event.target) || !takesNavigationPress(event, canvas)) return
    event.stopPropagation()
    // As the pan's own press: no text selection or middle-button autoscroll.
    event.preventDefault()
    down(event)
  }
  host?.addEventListener('pointerdown', overlayDown, true)
  canvas.addEventListener('pointerdown', mouseDown)
  canvas.addEventListener('pointermove', mouseMove)
  canvas.addEventListener('pointerup', mouseUp)
  canvas.addEventListener('pointercancel', mouseUp)
  return {
    wheel,
    dispose() {
      clearTimeout(wheelQuiet)
      navigationPressRules.delete(canvas)
      removeTouchNavigation()
      blur()
      listening.abort()
      host?.removeEventListener('pointerdown', overlayDown, true)
      canvas.removeEventListener('pointerdown', mouseDown)
      canvas.removeEventListener('pointermove', mouseMove)
      canvas.removeEventListener('pointerup', mouseUp)
      canvas.removeEventListener('pointercancel', mouseUp)
    },
  }
}

export interface OrthoPanZoomOptions {
  zoom: number
  onZoom(zoom: number): void
  /** A zoom that keeps the point under `client` (client px), pan and zoom in one step. */
  onZoomAt?(zoom: number, client: Point2): void
  /** The camera's pan in world units (the view places its camera from it). */
  pan: Point2
  onPan(pan: Point2): void
  clampZoom(zoom: number): number
  panMode: boolean
  enabled: boolean
  onOrdinaryWheel?(deltaY: number): boolean
}

/**
 * Pan and zoom for a flat orthographic view inside an R3F `<Canvas>` whose camera the caller
 * places from `zoom` and `pan`. Steps report through `onZoom` and `onPan` and continue from the
 * reported values until the props change. Ctrl/⌘-wheel zooms at the pointer, as in plans (the PDF
 * page view and the detail board take that wheel themselves); a pinch zooms between the two fingers.
 */
export function useOrthoPanZoom(options: OrthoPanZoomOptions): void {
  const { camera, gl, invalidate } = useThree()
  useOrthoPanZoomOn(gl.domElement, camera as Camera & { zoom: number }, invalidate, options)
}

/**
 * `useOrthoPanZoom` on any canvas: an R3F canvas through `useOrthoPanZoom`, or a 2D canvas (the
 * detail board, `src/pdf/board/board-view.tsx`) with a camera stand-in whose `zoom` is its px per
 * world unit and whose `matrix` is its axes (the identity for X right, Y up). `changed` asks for a
 * frame. The wheel listener sits on the canvas's parent, as `useOrthoPanZoom`'s.
 */
export function useOrthoPanZoomOn(
  canvas: HTMLCanvasElement | null,
  camera: OrthoPanCamera,
  changed: () => void,
  options: OrthoPanZoomOptions,
): void {
  const latest = useRef(options)
  latest.current = options
  const liveZoom = useRef(options.zoom),
    shownZoom = useRef(options.zoom),
    livePan = useRef(options.pan),
    shownPan = useRef(options.pan)
  if (shownZoom.current !== options.zoom) liveZoom.current = shownZoom.current = options.zoom
  if (shownPan.current.x !== options.pan.x || shownPan.current.y !== options.pan.y)
    livePan.current = shownPan.current = options.pan
  const handler = useRef<(event: WheelEvent) => void>(() => {})
  useEffect(() => {
    if (!canvas) return
    const source = canvas.parentElement ?? canvas
    const wheel = (event: WheelEvent) => handler.current(event)
    source.addEventListener('wheel', wheel, { passive: false })
    return () => source.removeEventListener('wheel', wheel)
  }, [canvas])
  const { panMode } = options
  useEffect(() => {
    if (!canvas) return
    const controls = installOrthoPanZoom(canvas, {
      camera,
      enabled: () => latest.current.enabled,
      panMode,
      idleCursor: '',
      zoom: () => liveZoom.current,
      canZoom: () => true,
      clampZoom: (zoom) => latest.current.clampZoom(zoom),
      setZoom: (zoom) => {
        liveZoom.current = zoom
        latest.current.onZoom(zoom)
      },
      ...(latest.current.onZoomAt && {
        zoomAt: (zoom: number, client: { x: number; y: number }) => {
          liveZoom.current = zoom
          latest.current.onZoomAt?.(zoom, client)
        },
      }),
      zoomGestureEnded: () => {},
      panBy: (delta) => {
        livePan.current = { x: livePan.current.x + delta.x, y: livePan.current.y + delta.y }
        latest.current.onPan(livePan.current)
      },
      panEnded: () => {},
      changed: () => changed(),
      interrupt: () => {},
      onOrdinaryWheel: (deltaY) => latest.current.onOrdinaryWheel?.(deltaY) ?? false,
    })
    handler.current = controls.wheel
    return () => {
      handler.current = () => {}
      controls.dispose()
    }
  }, [canvas, camera, changed, panMode])
}
