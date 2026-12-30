/**
 * The resize handles of a floating surface or a panel docked beside one, lifted from the Agent
 * panel (IA26). Each is a separator with the app's resize look, placed along a side of its
 * positioned parent, stepping by the arrow keys. `onResize` gets where the side goes in the same px
 * as `edge` (the grab's offset kept), on every move and once more to save on release. Other
 * attributes go on the separator.
 */
import { type HTMLAttributes, type PointerEvent, useRef, useState } from 'react'
import {
  RESIZE_HANDLE_X,
  RESIZE_HANDLE_Y,
  RESIZE_LINE_AT_LEFT,
  RESIZE_LINE_AT_RIGHT,
} from '../lib/resize-handle'
import { cn } from '../lib/utils'

/** One arrow key on a resize handle. */
export const FLOATING_RESIZE_STEP = 16

interface ResizeHandleProps
  extends Omit<HTMLAttributes<HTMLDivElement>, 'className' | 'onKeyDown' | 'role' | 'aria-label'> {
  /** The side's position now. */
  edge: number
  enabled: boolean
  label: string
  /** Before a step or a press (a surface in flight lands, `FloatingSurface.land`). */
  onStart?: () => void
  onResize: (edge: number, save: boolean) => void
}

/** The grab shared by both handles: pointer capture, the offset kept, `data-resizing`. */
function useResizeGrab({
  edge,
  enabled,
  onStart,
  onResize,
  coordinate,
}: Pick<ResizeHandleProps, 'edge' | 'enabled' | 'onStart' | 'onResize'> & {
  coordinate: (event: { clientX: number; clientY: number }) => number
}) {
  const grab = useRef<{ offset: number; id: number } | null>(null)
  const [resizing, setResizing] = useState(false)
  return {
    'data-resizing': resizing || undefined,
    onPointerDown: (event: PointerEvent<HTMLDivElement>) => {
      if (!enabled || event.button !== 0) return
      event.preventDefault()
      onStart?.()
      grab.current = { offset: coordinate(event) - edge, id: event.pointerId }
      setResizing(true)
      event.currentTarget.setPointerCapture(event.pointerId)
    },
    onPointerMove: (event: PointerEvent<HTMLDivElement>) => {
      const start = grab.current
      if (!start || event.pointerId !== start.id) return
      onResize(coordinate(event) - start.offset, false)
    },
    onPointerUp: (event: PointerEvent<HTMLDivElement>) => {
      const start = grab.current
      if (!start || event.pointerId !== start.id) return
      onResize(coordinate(event) - start.offset, true)
      if (event.currentTarget.hasPointerCapture(event.pointerId))
        event.currentTarget.releasePointerCapture(event.pointerId)
    },
    onLostPointerCapture: () => {
      grab.current = null
      setResizing(false)
    },
  }
}

/** A handle along a left or right side, dragged sideways; ←/→ step it and save. */
export function FloatingWidthHandle({
  side,
  edge,
  width,
  min,
  max,
  step = FLOATING_RESIZE_STEP,
  enabled,
  label,
  onStart,
  onResize,
  ...attributes
}: ResizeHandleProps & {
  side: 'left' | 'right'
  width: number
  min: number
  max: number
  step?: number
}) {
  const grab = useResizeGrab({
    edge,
    enabled,
    onResize,
    coordinate: (event) => event.clientX,
    ...(onStart && { onStart }),
  })
  return (
    <div
      {...attributes}
      {...grab}
      role="separator"
      aria-label={label}
      aria-orientation="vertical"
      aria-valuenow={Math.round(width)}
      aria-valuemin={min}
      aria-valuemax={max}
      tabIndex={enabled ? 0 : -1}
      className={cn(
        'absolute inset-y-0 z-10 w-[5px] cursor-col-resize touch-none',
        side === 'left' ? 'left-0' : 'right-0',
        RESIZE_HANDLE_X,
        side === 'left' ? RESIZE_LINE_AT_LEFT : RESIZE_LINE_AT_RIGHT,
      )}
      onKeyDown={(event) => {
        if (!enabled || (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight')) return
        event.preventDefault()
        onStart?.()
        onResize(edge + (event.key === 'ArrowLeft' ? -step : step), true)
      }}
    />
  )
}

/** A handle along the bottom edge, dragged up and down; ↑/↓ step it and save. */
export function FloatingHeightHandle({
  edge,
  height,
  min,
  step = FLOATING_RESIZE_STEP,
  enabled,
  label,
  onStart,
  onResize,
  ...attributes
}: ResizeHandleProps & { height: number | undefined; min: number; step?: number }) {
  const grab = useResizeGrab({
    edge,
    enabled,
    onResize,
    coordinate: (event) => event.clientY,
    ...(onStart && { onStart }),
  })
  return (
    <div
      {...attributes}
      {...grab}
      role="separator"
      aria-label={label}
      aria-orientation="horizontal"
      aria-valuenow={height === undefined ? undefined : Math.round(height)}
      aria-valuemin={min}
      tabIndex={enabled ? 0 : -1}
      className={cn(
        'absolute inset-x-0 bottom-0 z-10 h-[5px] cursor-ns-resize touch-none',
        RESIZE_HANDLE_Y,
      )}
      onKeyDown={(event) => {
        if (!enabled || (event.key !== 'ArrowUp' && event.key !== 'ArrowDown')) return
        event.preventDefault()
        onStart?.()
        onResize(edge + (event.key === 'ArrowUp' ? -step : step), true)
      }}
    />
  )
}
