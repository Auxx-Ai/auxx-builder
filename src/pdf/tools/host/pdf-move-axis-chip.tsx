/**
 * The axis chip of a sketch grip's move in the PDF app: the Builder's `MoveAxisChip` in markup and
 * look (`.move-axis-chip` in `src/app/styles.css`), without its scene code. It stands under the
 * distance badge; a click chooses and never takes focus or reaches the page.
 */
import { useLayoutEffect, useRef, useState } from 'react'
import type { Point2 } from '../../../geometry/vec2'
import type { PdfToolMoveAxis } from '../common'

export function PdfMoveAxisChip({
  axis,
  at,
  choose,
}: {
  axis: PdfToolMoveAxis
  /** The distance badge's place in the view, CSS px. */
  at: Point2
  choose(value: string): void
}) {
  const box = useRef<HTMLDivElement>(null)
  const [fill, setFill] = useState({ left: 0, width: 0 })
  const layout = axis.options.map((option) => option.value).join()
  useLayoutEffect(() => {
    const current = box.current?.querySelector<HTMLElement>(`[data-axis-option="${axis.value}"]`)
    setFill({ left: current?.offsetLeft ?? 0, width: current?.offsetWidth ?? 0 })
  }, [axis.value, layout])
  return (
    <div
      ref={box}
      className="measurement-helper move-axis-chip"
      data-measurement-helper="move-axis"
      role="radiogroup"
      aria-label="Move axis"
      // The badges around it let the pointer through; the chip takes it.
      style={{ left: at.x, top: at.y, pointerEvents: 'auto' }}
      onPointerDown={(event) => {
        event.preventDefault()
        event.stopPropagation()
      }}
      onMouseDown={(event) => event.preventDefault()}
      onClick={(event) => event.stopPropagation()}
      onContextMenu={(event) => event.stopPropagation()}
    >
      <span
        className="move-axis-fill"
        aria-hidden="true"
        style={{ transform: `translateX(${fill.left}px)`, width: fill.width }}
      />
      {axis.options.map((option) => {
        const current = option.value === axis.value
        return (
          <button
            key={option.value}
            type="button"
            role="radio"
            tabIndex={-1}
            data-axis-option={option.value}
            className={`move-axis-option${current ? ' current' : ''}`}
            aria-label={option.name}
            aria-checked={current}
            aria-disabled={option.disabledReason ? true : undefined}
            title={option.disabledReason ?? option.name}
            style={option.disabledReason ? { opacity: 0.45, cursor: 'default' } : undefined}
            onClick={() => {
              if (!current && !option.disabledReason) choose(option.value)
            }}
          >
            {option.label}
          </button>
        )
      })}
    </div>
  )
}
