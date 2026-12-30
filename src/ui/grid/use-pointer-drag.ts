/**
 * The shared pointer drag of the grid (auxxai's `use-pointer-drag.ts`, ported): document-level
 * pointer listeners, autoscroll when the pointer nears the scroll container's edges, the body's
 * cursor and text selection locked while dragging, Escape to abort. Range drag, the fill handle,
 * a header drag and the freeze line pass their own move and end callbacks. The listeners, frames
 * and body are those of the scroll container's window (a popped-out tile's, tile windows brief).
 */
import { type RefObject, useCallback, useEffect, useRef } from 'react'
import { ownerDocument, ownerWindow } from '../../app-windows/owner'

const AUTOSCROLL_EDGE = 30
const AUTOSCROLL_MAX_SPEED = 18

export interface PointerDragBegin {
  pointerId: number
  x: number
  y: number
  onMove(x: number, y: number): void
  onEnd(): void
  onEscape?(): void
  cursor?: string
  /** Where it autoscrolls: sideways only (a header drag), or both ways (the default). */
  axis?: 'x' | 'both'
}

interface DragState {
  active: boolean
  pointerId: number | null
  raf: number | null
  x: number
  y: number
  begin: PointerDragBegin | null
}

/** The autoscroll step (px per frame) of a pointer at `p` near the edges `lo`..`hi`. */
function edgeSpeed(p: number, lo: number, hi: number): number {
  const ramp = (dist: number) =>
    Math.max(
      1,
      Math.round(((AUTOSCROLL_EDGE - Math.max(0, dist)) / AUTOSCROLL_EDGE) * AUTOSCROLL_MAX_SPEED),
    )
  if (p < lo + AUTOSCROLL_EDGE) return -ramp(p - lo)
  if (p > hi - AUTOSCROLL_EDGE) return ramp(hi - p)
  return 0
}

export function usePointerDrag(scrollRef: RefObject<HTMLDivElement | null>) {
  const ref = useRef<DragState>({
    active: false,
    pointerId: null,
    raf: null,
    x: 0,
    y: 0,
    begin: null,
  })

  /** The body whose cursor and selection a drag locked (the grid's window's). */
  const lockedBody = useRef<HTMLElement | null>(null)
  const lock = useCallback(
    (on: boolean, cursor = 'cell') => {
      const body = on ? ownerDocument(scrollRef.current).body : lockedBody.current
      lockedBody.current = on ? body : null
      if (!body) return
      body.style.userSelect = on ? 'none' : ''
      body.style.cursor = on ? cursor : ''
    },
    [scrollRef],
  )

  const end = useCallback(() => {
    const s = ref.current
    if (!s.active) return
    s.active = false
    s.pointerId = null
    if (s.raf !== null) ownerWindow(scrollRef.current).cancelAnimationFrame(s.raf)
    s.raf = null
    lock(false)
    const begin = s.begin
    s.begin = null
    begin?.onEnd()
  }, [lock, scrollRef])

  const tick = useCallback(() => {
    const s = ref.current
    const container = scrollRef.current
    if (!s.active || !container) return
    const rect = container.getBoundingClientRect()
    const dy = s.begin?.axis === 'x' ? 0 : edgeSpeed(s.y, rect.top, rect.bottom)
    const dx = edgeSpeed(s.x, rect.left, rect.right)
    if (dx !== 0 || dy !== 0) {
      container.scrollTop += dy
      container.scrollLeft += dx
      s.begin?.onMove(s.x, s.y)
    }
    s.raf = ownerWindow(container).requestAnimationFrame(tick)
  }, [scrollRef])

  useEffect(() => {
    const doc = ownerDocument(scrollRef.current)
    const move = (e: PointerEvent) => {
      const s = ref.current
      if (!s.active || (s.pointerId !== null && e.pointerId !== s.pointerId)) return
      s.x = e.clientX
      s.y = e.clientY
      s.begin?.onMove(e.clientX, e.clientY)
    }
    const up = (e: PointerEvent) => {
      const s = ref.current
      if (!s.active || (s.pointerId !== null && e.pointerId !== s.pointerId)) return
      end()
    }
    const key = (e: KeyboardEvent) => {
      const s = ref.current
      if (!s.active || e.key !== 'Escape') return
      e.preventDefault()
      e.stopPropagation()
      s.begin?.onEscape?.()
      end()
    }
    doc.addEventListener('pointermove', move)
    doc.addEventListener('pointerup', up)
    doc.addEventListener('pointercancel', up)
    doc.addEventListener('keydown', key, true)
    return () => {
      doc.removeEventListener('pointermove', move)
      doc.removeEventListener('pointerup', up)
      doc.removeEventListener('pointercancel', up)
      doc.removeEventListener('keydown', key, true)
      if (ref.current.active) lock(false)
    }
  }, [end, lock, scrollRef])

  return useCallback(
    (begin: PointerDragBegin) => {
      const s = ref.current
      if (s.active) end()
      s.active = true
      s.pointerId = begin.pointerId
      s.x = begin.x
      s.y = begin.y
      s.begin = begin
      lock(true, begin.cursor)
      s.raf = ownerWindow(scrollRef.current).requestAnimationFrame(tick)
    },
    [end, lock, tick, scrollRef],
  )
}
