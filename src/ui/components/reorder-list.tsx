import type { ReactNode } from 'react'
import { slotToIndex } from '../hooks/reorder'
import { useListDrag } from '../hooks/use-list-drag'
import { cn } from '../lib/utils'
import { DragGhost } from './drag-ghost'
import { InsertionLine } from './insertion-line'

/** What `ReorderList`'s `children` can draw from: the rows being dragged, none when idle. */
export interface ReorderListState {
  /** The rows being dragged (their ghost still settling counts); empty when idle. */
  movingIds: ReadonlySet<string>
  /** A drag is in progress (not settling). */
  dragging: boolean
}

/**
 * A reorderable list (RO2): `useListDrag` with its insertion line, its ghost (`DragGhost`, tilting
 * with `useDragTilt`) and no text selection while dragging, as Form Fields puts them together by
 * hand. The caller renders the rows in `children`, each with `data-list-drag-row={id}` and, in
 * `handle` mode (the default, RO11), a `TreeRowGrip` with `label` as its handle; `children` may be
 * a function of the drag (`ReorderListState`), to dim the moved rows.
 *
 * `onMove(movingIds, toIndex)` gets the first moved row's index in the new order (RO3), only when
 * the order changes; `canDrop` refuses a place in the same terms. Alt+↑ / Alt+↓ (and plain ↑ / ↓
 * on a grip) move a row one place, Alt+⇧+↑ / Alt+⇧+↓ to the top or the bottom (RO4). With
 * `selectedIds` a press on a selected row moves every selected row. `renderGhost(id)` is a moved
 * row's card in the ghost (a `DragCard`), the grabbed one first.
 */
export function ReorderList({
  ids,
  onMove,
  canDrop,
  handle = true,
  selectedIds = [],
  disabled,
  renderGhost,
  onStart,
  className,
  children,
}: {
  ids: readonly string[]
  onMove: (movingIds: readonly string[], toIndex: number) => void
  canDrop?: (movingIds: readonly string[], toIndex: number) => boolean
  handle?: boolean
  selectedIds?: readonly string[]
  disabled?: boolean
  renderGhost: (id: string) => ReactNode
  /** The drag began; `grabId` is the pressed row (select it when it was not selected). */
  onStart?: (movingIds: readonly string[], grabId: string) => void
  className?: string
  children: ReactNode | ((state: ReorderListState) => ReactNode)
}) {
  const drag = useListDrag({
    ids,
    selectedIds,
    disabled,
    handle,
    keyboard: true,
    canDrop: (movingIds, target) => {
      if (target.kind !== 'slot') return false
      const toIndex = slotToIndex(ids, movingIds, target.slot)
      return toIndex !== null && (canDrop?.(movingIds, toIndex) ?? true)
    },
    onStart,
    onDrop: (movingIds, target) => {
      const toIndex = target.kind === 'slot' ? slotToIndex(ids, movingIds, target.slot) : null
      if (toIndex !== null) onMove(movingIds, toIndex)
    },
  })
  const current = drag.drag
  const state: ReorderListState = {
    movingIds: new Set(current?.movingIds),
    dragging: current?.phase === 'dragging',
  }
  return (
    <div
      ref={drag.listRef}
      {...drag.listProps}
      data-reorder-list
      className={cn('relative', state.dragging && 'select-none', className)}
    >
      {typeof children === 'function' ? children(state) : children}
      {current?.phase === 'dragging' && current.mark && <InsertionLine mark={current.mark} />}
      {current && (
        <DragGhost
          pointer={drag.pointer}
          grab={current.grab}
          count={current.movingIds.length}
          settleTo={current.settleTo}
          onSettled={drag.settled}
          cards={[current.grabId, ...current.movingIds.filter((id) => id !== current.grabId)]
            .slice(0, 4)
            .map((id) => renderGhost(id))}
        />
      )}
    </div>
  )
}
