import { X } from 'lucide-react'
import { type ReactNode, useRef, useState } from 'react'
import { cn } from '../lib/utils'
import {
  clampTileSplitWidth,
  readTileSplitWidth,
  storeTileSplitWidth,
  TILE_SPLIT_MIN_WIDTH,
  TILE_SPLIT_STEP,
  tileSplitMaxWidth,
} from '../tile-split-width'
import { Button } from './button'
import { createDockResizeDrag } from './dock-panel'
import { RESIZE_HANDLE_X } from '../lib/resize-handle'

/**
 * A tile split in two (the Drawing index's tables and the chosen table's rows): the main pane, and `side` on its right when there is one, each laying out
 * its own scrolling. The line between them is a drag handle (`role="separator"`; ←/→ step 16 px, a
 * double-click goes back to the default), the side pane at least 200 px and the main pane keeping
 * 200 px. Its width is `defaultWidth` (absent: half the tile) until resized, then remembered per
 * `resizeId` in local storage; without one it holds while mounted. The side pane closes with a
 * `TileCloseButton` in its own toolbar.
 */
export function TileSplit({
  side,
  resizeId,
  defaultWidth,
  label = 'Resize side pane',
  className,
  children,
}: {
  /** The pane on the right; absent (or false): the main pane alone. */
  side?: ReactNode
  resizeId?: string
  /** The side pane's width, CSS px, until resized; absent: half the tile. */
  defaultWidth?: number
  /** The handle's accessible name. */
  label?: string
  className?: string
  children: ReactNode
}) {
  const rootRef = useRef<HTMLDivElement>(null)
  const sideRef = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(() => readTileSplitWidth(resizeId))
  const [draft, setDraft] = useState<number | null>(null)
  const containerWidth = () => rootRef.current?.clientWidth ?? 0
  const commit = (next: number | null) => {
    const clamped = next === null ? null : clampTileSplitWidth(next, containerWidth())
    setWidth(clamped)
    storeTileSplitWidth(resizeId, clamped)
  }
  const latest = useRef(commit)
  latest.current = commit
  const [drag] = useState(() =>
    createDockResizeDrag(
      () => ({
        side: 'right',
        minWidth: TILE_SPLIT_MIN_WIDTH,
        maxWidth: tileSplitMaxWidth(containerWidth()),
      }),
      setDraft,
      (next) => latest.current(next),
    ),
  )
  // The width shown: a drag's draft, the one set, the default; none: half the tile.
  const shown = draft ?? width ?? defaultWidth ?? null
  // The width a drag or a key starts from: the pane as laid out.
  const current = () => shown ?? sideRef.current?.offsetWidth ?? TILE_SPLIT_MIN_WIDTH
  return (
    <div ref={rootRef} data-slot="tile-split" className={cn('flex h-full min-h-0', className)}>
      <div data-slot="tile-split-main" className="relative flex min-w-0 flex-1 flex-col">
        {children}
      </div>
      {side && (
        <div
          ref={sideRef}
          data-slot="tile-split-side"
          className={cn(
            'relative flex min-w-0 flex-col border-l border-border',
            shown === null ? 'flex-1' : 'shrink-0',
          )}
          style={shown === null ? undefined : { width: shown }}
        >
          {side}
          <div
            role="separator"
            aria-label={label}
            aria-orientation="vertical"
            aria-valuenow={Math.round(current())}
            aria-valuemin={TILE_SPLIT_MIN_WIDTH}
            tabIndex={0}
            data-slot="tile-split-handle"
            data-resizing={draft !== null || undefined}
            // Centred on the side pane's left rule, where its line shows.
            className={cn(
              'absolute inset-y-0 -left-[2px] z-40 w-[5px] touch-none cursor-col-resize',
              RESIZE_HANDLE_X,
            )}
            onKeyDown={(event) => {
              if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
                event.preventDefault()
                commit(current() + (event.key === 'ArrowLeft' ? TILE_SPLIT_STEP : -TILE_SPLIT_STEP))
              }
            }}
            onDoubleClick={() => commit(null)}
            onPointerDown={(event) => {
              if (event.button !== 0) return
              event.preventDefault()
              drag.start(event.clientX, current())
              event.currentTarget.setPointerCapture(event.pointerId)
            }}
            onPointerMove={(event) => {
              if (drag.active && event.currentTarget.hasPointerCapture(event.pointerId))
                drag.move(event.clientX)
            }}
            onPointerUp={(event) => {
              drag.end()
              if (event.currentTarget.hasPointerCapture(event.pointerId))
                event.currentTarget.releasePointerCapture(event.pointerId)
            }}
            onLostPointerCapture={() => drag.end()}
          />
        </div>
      )}
    </div>
  )
}

/** The close button of a `TileSplit`'s side pane, at the end of its toolbar (`trailing`). */
export function TileCloseButton({ label, onClick }: { label: string; onClick(): void }) {
  return (
    <Button variant="ghost" size="xs" aria-label={label} onClick={onClick}>
      <X size={14} />
    </Button>
  )
}
