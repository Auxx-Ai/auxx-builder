import { ownerWindow } from '../../app-windows/owner'
import { listenAppWindows } from '../../app-windows/listen'
import { HANDLE_STYLE, DRAG_START_PX, TOUCH_POINTER } from '../../config/editor-policy'
import {
  type MouseEvent as ReactMouseEvent,
  type PointerEvent,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import { Raycaster, Vector3 } from 'three'

import type { SketchPlane } from '../../editor/sketch/plane-types'
import type { Point2 } from '../../geometry/vec2'
import { useTouchPointer } from '../../ui/lib/pointer-kind'
import { startStickyGripFollow } from '../family-sticky-grip'
import {
  ndcToPixelX,
  ndcToPixelY,
  rayThroughClient,
  sketchPointOnRay,
} from '../interaction/screen-ray'
import { useDomOverlay } from '../use-dom-overlay'
import { beyondDragThreshold, releaseCapture } from '../interaction/pointer-drag'
import { cameraZoom } from './zoom-scaled'

/** A press that moves no farther than this (a finger uses the touch threshold) is a click. */
export const GRIP_DRAG = { px: DRAG_START_PX.item, touch: true } as const

/** A view-plane point under a client position (the plane may be a section's). */
export function usePlanePoint(plane: SketchPlane) {
  const { camera, gl } = useThree()
  const raycaster = useMemo(() => new Raycaster(), [])
  return (clientX: number, clientY: number): Point2 | null => {
    const rect = gl.domElement.getBoundingClientRect()
    rayThroughClient(raycaster, camera, rect, clientX, clientY)
    return sketchPointOnRay(plane, raycaster.ray)
  }
}

/** One grip of a selected view annotation. */
export interface AnnotationGrip<K extends string = string> {
  /** Names the grip among the annotation's grips; the value of its `data-<hook>-grip`. */
  key: K
  /** Where it sits, in the annotation's view plane (view-plane mm). */
  point: Point2
  /** Its accessible name (`aria-label`), such as "Move text". */
  label: string
  /**
   * `round` for a grip that turns; `square` (the default) for move/width handles;
   * `point` for leader arrow ends; `diamond` for leader elbows.
   */
  shape?: 'square' | 'round' | 'point' | 'diamond'
  /** CSS cursor over the grip. Default `move`. */
  cursor?: string
}

/** What a grip's edit may read of the pointer that drags it. */
export interface AnnotationGripPointer {
  /** View-plane mm per CSS pixel at the current zoom. */
  mmPerPixel: number
  pointerType: string
  altKey: boolean
  shiftKey: boolean
  ctrlKey: boolean
  metaKey: boolean
  /** Where the pointer is on screen (CSS px), when the event has it. */
  clientX?: number
  clientY?: number
}

export interface AnnotationGripsProps<K extends string, E> {
  /** The annotation's record id: the value of the overlay's `data-<hook>-grips`. */
  id: string
  /**
   * The annotation kind's hook name (`text`, `elevation`): the overlay carries
   * `data-<hook>-grips="<id>"` and the class `<hook>-grip-overlay`, each grip
   * `data-<hook>-grip="<key>"`.
   */
  hook: string
  /** The view plane the annotation lies in (the plan's, or a section's). */
  plane: SketchPlane
  /**
   * The grips at a zoom (view-plane mm per CSS pixel). Read every frame, so the grips follow the
   * camera and the previewed annotation; pass a function of the latest props.
   */
  grips: (mmPerPixel: number) => readonly AnnotationGrip<K>[]
  /**
   * The edit grip `key` makes when dragged to `point` (view-plane mm; snap it here if the grip
   * snaps). Null: no edit at this point, so nothing previews and a release there commits nothing.
   */
  edit: (key: K, point: Point2, pointer: AnnotationGripPointer) => E | null
  /** While dragging: the edit to show, without saving. Null ends the preview (release or cancel). */
  onPreview: (edit: E | null) => void
  /** On release: the one edit to save (one command, one undo step). */
  onCommit: (edit: E, key: K) => void
  /**
   * When true, a committed release invokes `onCommit` without calling `onPreview(null)` first so
   * the consumer can hold its preview across a deferred commit handoff. Cancelled or unmoved
   * releases still call `onPreview(null)`.
   */
  holdPreviewOnCommit?: boolean
  /**
   * A press and release without a drag, such as Shift-click on an arrow grip to remove its leader.
   * Return `false` to let the click fall through to sticky click-to-follow; omit `onClick` to
   * enable sticky follow on all grips.
   */
  onClick?: (key: K, pointer: AnnotationGripPointer) => boolean | void
  /** The grips' hit area in touch mode, px; default `TOUCH_POINTER.gripHitPx`. */
  touchHitPx?: number
  /** A double-click on grip `key` (after its two clicks), such as fitting a text box to its text. */
  onDoubleClick?: (key: K, pointer: AnnotationGripPointer) => void
}

/**
 * The grips of one selected view annotation (text notes, elevation annotations): DOM handles over
 * the canvas at their view-plane points, the look and behaviour the text note grips have had since
 * TX. A drag captures the pointer and previews its edit, the release commits one edit, Escape or a
 * cancelled pointer ends the drag with nothing saved. In touch mode each grip has an invisible hit
 * area `TOUCH_POINTER.gripHitPx` across; the drawn grip keeps its size. Nothing mounts off screen
 * (`useDomOverlay`); the caller leaves it out in export mode and for a locked annotation.
 */
/** Side of the drawn grip in CSS pixels, ring included. */
const GRIP_PX = HANDLE_STYLE.annotationSizePx

export function AnnotationGrips<K extends string, E>(props: AnnotationGripsProps<K, E>) {
  const { id, hook, plane, touchHitPx = TOUCH_POINTER.gripHitPx } = props
  const { camera, gl, size } = useThree()
  const planePoint = usePlanePoint(plane)
  const touch = useTouchPointer()
  const [placed, setPlaced] = useState<(AnnotationGrip<K> & { x: number; y: number })[]>([])
  const drag = useRef<{
    key: K
    pointer: number
    target: Element
    startX: number
    startY: number
    /** The press has moved beyond the drag threshold. */
    moved: boolean
    edit: E | null
  } | null>(null)
  const sticky = useRef<{
    stop: () => void
    key: K
    edit: E | null
  } | null>(null)
  const latest = useRef(props)
  latest.current = props
  const planePointRef = useRef(planePoint)
  planePointRef.current = planePoint
  const zoomMmPerPixel = () => 1 / cameraZoom(camera)

  useFrame(() => {
    const next = latest.current.grips(zoomMmPerPixel()).map((grip) => {
      const v = new Vector3(...plane.toWorld(grip.point)).project(camera)
      return {
        ...grip,
        x: Math.round(ndcToPixelX(v.x, size.width)),
        y: Math.round(ndcToPixelY(v.y, size.height)),
      }
    })
    if (
      next.length !== placed.length ||
      next.some(
        (g, i) =>
          g.key !== placed[i].key ||
          g.x !== placed[i].x ||
          g.y !== placed[i].y ||
          g.label !== placed[i].label ||
          g.shape !== placed[i].shape ||
          g.cursor !== placed[i].cursor,
      )
    )
      setPlaced(next)
  })

  const pointerOf = (event: {
    pointerType?: string
    altKey: boolean
    shiftKey: boolean
    ctrlKey: boolean
    metaKey: boolean
    clientX?: number
    clientY?: number
  }): AnnotationGripPointer => ({
    mmPerPixel: zoomMmPerPixel(),
    pointerType: event.pointerType ?? 'mouse',
    altKey: event.altKey,
    shiftKey: event.shiftKey,
    ctrlKey: event.ctrlKey,
    metaKey: event.metaKey,
    ...(event.clientX === undefined ? {} : { clientX: event.clientX, clientY: event.clientY }),
  })

  /** Ends the drag or sticky follow without saving (Escape, a cancelled pointer, unmount). */
  const cancel = () => {
    const current = drag.current
    if (current) {
      drag.current = null
      releaseCapture(current.target, current.pointer)
      latest.current.onPreview(null)
    }
    const currentSticky = sticky.current
    if (currentSticky) {
      sticky.current = null
      currentSticky.stop()
      latest.current.onPreview(null)
    }
  }
  const cancelRef = useRef(cancel)
  cancelRef.current = cancel
  useEffect(() => {
    // Capture phase: Escape ends the grip drag only, before the editor's own Escape handling.
    const key = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || !drag.current) return
      event.preventDefault()
      event.stopPropagation()
      cancelRef.current()
    }
    const stopListening = listenAppWindows('window', 'keydown', key, true)
    return () => {
      stopListening()
      cancelRef.current()
    }
  }, [])

  const move = (event: PointerEvent, finish: boolean) => {
    const current = drag.current
    if (!current || current.pointer !== event.pointerId) return
    event.preventDefault()
    event.stopPropagation()
    const l = latest.current
    if (
      !current.moved &&
      beyondDragThreshold(
        { x: current.startX, y: current.startY },
        { x: event.clientX, y: event.clientY },
        GRIP_DRAG,
        event.pointerType,
      )
    )
      current.moved = true
    if (current.moved) {
      const point = planePoint(event.clientX, event.clientY)
      if (point) {
        current.edit = l.edit(current.key, point, pointerOf(event))
        l.onPreview(current.edit)
      }
    }
    if (finish) {
      drag.current = null
      const commits = current.moved && current.edit !== null
      if (!commits || !l.holdPreviewOnCommit) l.onPreview(null)
      // The browser's trailing click lands on the grip and bubbles to the div R3F listens on. A
      // press on empty canvas before this one is still R3F's last press, so that click would reach
      // the surface behind the grip and clear the selection. Swallow that one click.
      const swallow = (click: MouseEvent) => {
        click.stopPropagation()
        click.preventDefault()
      }
      // The click comes in the window of the release (a view's tile window).
      const win = ownerWindow(event.nativeEvent)
      win.addEventListener('click', swallow, { capture: true, once: true })
      win.setTimeout(() => win.removeEventListener('click', swallow, true), 0)
      if (!current.moved) {
        const ptr = pointerOf(event)
        const handled = l.onClick ? l.onClick(current.key, ptr) : false
        if (handled === false) {
          const stickyKey = current.key
          if (sticky.current) {
            const prev = sticky.current
            sticky.current = null
            prev.stop()
          }
          const stop = startStickyGripFollow({
            canvas: gl.domElement,
            onMove: (ev) => {
              const point = planePointRef.current(ev.clientX, ev.clientY)
              if (!point) return
              const nextProps = latest.current
              const nextEdit = nextProps.edit(stickyKey, point, pointerOf(ev))
              if (sticky.current) sticky.current.edit = nextEdit
              nextProps.onPreview(nextEdit)
            },
            onCommit: (ev) => {
              const activeSticky = sticky.current
              sticky.current = null
              const nextProps = latest.current
              const point = planePointRef.current(ev.clientX, ev.clientY)
              const finalEdit = point
                ? nextProps.edit(stickyKey, point, pointerOf(ev))
                : (activeSticky?.edit ?? null)
              const didCommit = finalEdit !== null
              if (!didCommit || !nextProps.holdPreviewOnCommit) nextProps.onPreview(null)
              if (finalEdit !== null) nextProps.onCommit(finalEdit, stickyKey)
            },
            onCancel: () => {
              sticky.current = null
              latest.current.onPreview(null)
            },
          })
          sticky.current = { stop, key: stickyKey, edit: null }
        }
      } else if (current.edit !== null) l.onCommit(current.edit, current.key)
    }
  }
  const handlers = (key: K) => ({
    onPointerDown: (event: PointerEvent) => {
      if (event.button !== 0) return
      event.preventDefault()
      event.stopPropagation()
      event.currentTarget.setPointerCapture(event.pointerId)
      drag.current = {
        key,
        pointer: event.pointerId,
        target: event.currentTarget,
        startX: event.clientX,
        startY: event.clientY,
        moved: false,
        edit: null,
      }
    },
    onPointerMove: (event: PointerEvent) => move(event, false),
    onPointerUp: (event: PointerEvent) => move(event, true),
    onPointerCancel: (event: PointerEvent) => {
      if (!drag.current || drag.current.pointer !== event.pointerId) return
      drag.current = null
      latest.current.onPreview(null)
    },
    onLostPointerCapture: (event: PointerEvent) => {
      if (!drag.current || drag.current.pointer !== event.pointerId) return
      drag.current = null
      latest.current.onPreview(null)
    },
    onDoubleClick: (event: ReactMouseEvent) => {
      const l = latest.current
      if (!l.onDoubleClick) return
      event.preventDefault()
      event.stopPropagation()
      l.onDoubleClick(key, pointerOf(event))
    },
  })

  useDomOverlay(
    gl.domElement.parentElement,
    placed.length ? (
      <div
        className={`${hook}-grip-overlay`}
        {...{ [`data-${hook}-grips`]: id }}
        style={{ position: 'absolute', inset: 0, pointerEvents: 'none', overflow: 'hidden' }}
      >
        {placed.flatMap((grip) => {
          const cursor = grip.cursor ?? 'move'
          const shape = grip.shape ?? 'square'
          const gripPx = shape === 'point' ? Math.max(7, GRIP_PX - 1) : GRIP_PX
          return [
            touch && (
              <div
                key={`${grip.key}:hit`}
                aria-hidden="true"
                {...handlers(grip.key)}
                style={{
                  position: 'absolute',
                  left: grip.x - touchHitPx / 2,
                  top: grip.y - touchHitPx / 2,
                  width: touchHitPx,
                  height: touchHitPx,
                  borderRadius: '50%',
                  cursor,
                  pointerEvents: 'auto',
                  touchAction: 'none',
                }}
              />
            ),
            <div
              key={grip.key}
              role="button"
              tabIndex={-1}
              aria-label={grip.label}
              data-grip-shape={shape}
              {...{ [`data-${hook}-grip`]: grip.key }}
              {...handlers(grip.key)}
              // Solid accent: `.canvas-handle-square` fills it in the selection colour inside a
              // ring in the background colour.
              className="canvas-handle-square"
              style={{
                position: 'absolute',
                left: grip.x - gripPx / 2,
                top: grip.y - gripPx / 2,
                width: gripPx,
                height: gripPx,
                borderRadius:
                  shape === 'round' || shape === 'point'
                    ? '50%'
                    : shape === 'diamond'
                      ? 0
                      : HANDLE_STYLE.annotationCornerRadiusPx,
                borderWidth: HANDLE_STYLE.ringWidthPx,
                ...(shape === 'diamond'
                  ? { clipPath: 'polygon(50% 0%, 100% 50%, 50% 100%, 0% 50%)' }
                  : {}),
                cursor,
                pointerEvents: 'auto',
                touchAction: 'none',
              }}
            />,
          ]
        })}
      </div>
    ) : null,
    // Grips show inside a session only for a record the session edits (a text of the family view
    // session): they stay at full strength and take the pointer under the edit-focus veil.
    { keep: true },
  )
  return null
}
