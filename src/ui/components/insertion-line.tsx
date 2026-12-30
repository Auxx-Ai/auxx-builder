import type { InsertionMark } from '../hooks/use-list-drag'

/** The line's inset from the list's sides, px (`inset-x-1`). */
const LINE_INSET_PX = 4

/**
 * The line that shows where dragged rows will land (`useListDrag`), in the list, which is a
 * positioned element: across the list `top` px from its top, or with `mark` the drag's mark (a line
 * indented to a tree row's depth, a vertical line between two tiles of a grid, item views plan, or
 * the outline of the tree row a drop goes into).
 */
export function InsertionLine({ top, mark }: { top?: number; mark?: InsertionMark }) {
  if (mark?.kind === 'vertical')
    return (
      <div
        aria-hidden
        data-insertion-line="vertical"
        className="pointer-events-none absolute z-10 w-0.5 -translate-x-1/2 rounded-full bg-info"
        style={{ left: mark.left, top: mark.top, height: mark.length }}
      />
    )
  if (mark?.kind === 'into')
    return (
      <div
        aria-hidden
        data-insertion-line="into"
        className="pointer-events-none absolute right-0 z-10 rounded-md ring-2 ring-info"
        style={{ left: mark.indentPx, top: mark.top, height: mark.height }}
      />
    )
  return (
    <div
      aria-hidden
      data-insertion-line
      className="pointer-events-none absolute right-1 z-10 h-0.5 -translate-y-1/2 rounded-full bg-info"
      style={{ top: mark ? mark.top : top, left: LINE_INSET_PX + (mark?.indentPx ?? 0) }}
    />
  )
}
