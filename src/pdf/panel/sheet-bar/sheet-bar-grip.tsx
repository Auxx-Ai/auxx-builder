/**
 * The sheet bar's edge towards the drawing: a separator over the seam, a wide grab area drawing the
 * one `--info` line of every resize handle (`RESIZE_HANDLE_Y`). Dragging it snaps to whole lines, a
 * double-click goes back to one line, the arrow keys step, Home and End go to the least and the
 * most lines. Every tile's bar follows, through the preference.
 */
import { useRef, useState } from 'react'
import type { ItemViewChoice } from '../../../ui/components/item-view-model'
import { RESIZE_HANDLE_Y } from '../../../ui/lib/resize-handle'
import { cn } from '../../../ui/lib/utils'
import { sheetBarHeight, sheetBarLinesAfterKey, sheetBarLinesOfDrag } from './sheet-bar-model'

export function SheetBarGrip({
  lines,
  maxLines,
  position,
  view,
  onLines,
}: {
  /** The lines shown. */
  lines: number
  /** The most lines the tile has room for. */
  maxLines: number
  position: 'top' | 'bottom'
  view: ItemViewChoice
  onLines: (lines: number) => void
}) {
  const press = useRef<{ y: number; heightPx: number } | null>(null)
  const [resizing, setResizing] = useState(false)
  return (
    <div
      role="separator"
      aria-orientation="horizontal"
      aria-label="Resize sheet bar"
      aria-valuenow={lines}
      aria-valuemin={1}
      aria-valuemax={maxLines}
      title="Drag to resize. Double-click for one line."
      tabIndex={0}
      className={cn('sheet-bar-grip', RESIZE_HANDLE_Y)}
      data-sheet-bar-grip
      data-resizing={resizing || undefined}
      onDoubleClick={() => onLines(1)}
      onKeyDown={(event) => {
        const next = sheetBarLinesAfterKey(event.key, lines, maxLines, position)
        if (next === null) return
        event.preventDefault()
        onLines(next)
      }}
      onPointerDown={(event) => {
        if (event.button !== 0) return
        event.preventDefault()
        event.currentTarget.setPointerCapture(event.pointerId)
        press.current = { y: event.clientY, heightPx: sheetBarHeight(lines, view) }
        setResizing(true)
      }}
      onPointerMove={(event) => {
        if (!press.current) return
        const { y, heightPx } = press.current
        const next = sheetBarLinesOfDrag(heightPx, event.clientY - y, position, maxLines, view)
        if (next !== lines) onLines(next)
      }}
      onPointerUp={(event) => {
        if (event.currentTarget.hasPointerCapture(event.pointerId))
          event.currentTarget.releasePointerCapture(event.pointerId)
      }}
      onLostPointerCapture={() => {
        press.current = null
        setResizing(false)
      }}
    />
  )
}
