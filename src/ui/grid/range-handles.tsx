import type { CSSProperties, PointerEvent } from 'react'
import { cn } from '../lib/utils'

/**
 * The selection's corner handles: a finger scrolls the grid, so it grows the selection by these
 * (`dragRangeHandle`). Fill is in the held cell's menu.
 */
export function RangeHandles({
  rect,
  tone,
  endOnly,
  onPointerDown,
}: {
  /** The selection's rectangle on the body, px. */
  rect: CSSProperties
  tone?: 'amber'
  /** The grid selects rows: the selection grows downward only. */
  endOnly: boolean
  onPointerDown(e: PointerEvent<HTMLDivElement>, corner: 'start' | 'end'): void
}) {
  const corners = endOnly ? (['end'] as const) : (['start', 'end'] as const)
  return (
    <>
      {corners.map((corner) => (
        <div
          key={corner}
          data-grid-range-handle={corner}
          onPointerDown={(e) => onPointerDown(e, corner)}
          className="absolute z-20 flex size-11 touch-none items-center justify-center"
          style={{
            top: (rect.top as number) + (corner === 'end' ? (rect.height as number) : 0) - 22,
            left: (rect.left as number) + (corner === 'end' ? (rect.width as number) : 0) - 22,
          }}
        >
          <div
            className={cn(
              'size-3.5 rounded-full border-2 bg-background shadow-sm',
              tone === 'amber' ? 'border-amber-500' : 'border-primary',
            )}
          />
        </div>
      ))}
    </>
  )
}
