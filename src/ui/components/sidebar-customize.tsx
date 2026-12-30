/**
 * A sidebar's edit mode (sidebar customize plan), shared by the PDF sidebar and the Estimator's: in
 * place of the sections, one list of their headers. Each row has a grab handle where the icon was
 * (only where the sidebar reorders), the label, a hint for a section that does not apply now, and a
 * switch (on: shown). A row moves by a drag of the handle or the row (`useListDrag`, the tilting
 * `DragGhost` and an `InsertionLine`, as Form fields), or by Alt+↑ / Alt+↓ on its handle; Space
 * toggles its switch, Escape leaves edit mode. Changes apply at once; Reset puts back the default.
 */
import {
  type ComponentType,
  type HTMLAttributes,
  type KeyboardEvent,
  type RefObject,
  useEffect,
  useLayoutEffect,
  useRef,
} from 'react'
import { Check, Settings2 } from 'lucide-react'
import { clamp } from '../../units/numbers'
import { useListDrag } from '../hooks/use-list-drag'
import { cn } from '../lib/utils'
import { Button } from './button'
import { DragCard, DragGhost } from './drag-ghost'
import { IconButton } from './icon-button'
import { InsertionLine } from './insertion-line'
import { Switch } from './switch'
import { TreeRow, TreeRowGrip } from './tree-row'

const NO_IDS: readonly string[] = Object.freeze([])

/**
 * The order of `ids` with `movingIds` dropped at `slot` (0: before the first, `ids.length`: after
 * the last); null when that changes nothing.
 */
export function customizeDropOrder<T extends string>(
  ids: readonly T[],
  movingIds: readonly string[],
  slot: number,
): T[] | null {
  const moving = new Set(movingIds)
  const moved = ids.filter((id) => moving.has(id))
  if (!moved.length) return null
  const before = ids.slice(0, slot).filter((id) => moving.has(id)).length
  const rest = ids.filter((id) => !moving.has(id))
  const at = clamp(slot - before, 0, rest.length)
  const order = [...rest.slice(0, at), ...moved, ...rest.slice(at)]
  return order.every((id, index) => id === ids[index]) ? null : order
}

/** The order of `ids` with `id` moved one place up (-1) or down (1); null at the end it moves to. */
export function customizeMovedOrder<T extends string>(
  ids: readonly T[],
  id: T,
  step: -1 | 1,
): T[] | null {
  const index = ids.indexOf(id)
  const to = index + step
  if (index < 0 || to < 0 || to >= ids.length) return null
  const order = [...ids]
  order[index] = ids[to]
  order[to] = id
  return order
}

/** One section of the edit list: its id, label and icon as its header shows them. */
export interface SidebarCustomizeEntry<T extends string = string> {
  id: T
  label: string
  icon: ComponentType<{ 'aria-hidden'?: boolean | 'true' }>
}

export interface SidebarCustomizeListProps<T extends string> {
  /** The sections listed, in their order. */
  entries: readonly SidebarCustomizeEntry<T>[]
  /** Whether a section is shown (its switch). */
  isShown: (id: T) => boolean
  onShownChange: (id: T, shown: boolean) => void
  /** The rows in a new order (a drag, Alt+↑ / Alt+↓); absent: the list does not reorder. */
  onOrderChange?: (ids: T[]) => void
  /** Per section that does not apply now, its hint (C8); the row is greyed, still switched. */
  hints?: Partial<Record<T, string>>
  /** Reset: the default layout back. */
  onReset: () => void
  /** Leaves edit mode (Escape). */
  onDone: () => void
  /** The list's scrolling element, for a host that reads where it renders. */
  scrollerRef?: RefObject<HTMLDivElement | null>
}

export function SidebarCustomizeList<T extends string>({
  entries,
  isShown,
  onShownChange,
  onOrderChange,
  hints = {},
  onReset,
  onDone,
  scrollerRef,
}: SidebarCustomizeListProps<T>) {
  const ownScroller = useRef<HTMLDivElement>(null)
  const scroller = scrollerRef ?? ownScroller
  const ids = entries.map((entry) => entry.id)
  const byId = new Map(entries.map((entry) => [entry.id as string, entry]))
  const reorders = !!onOrderChange
  const drag = useListDrag({
    ids,
    selectedIds: NO_IDS,
    layout: 'list',
    disabled: !reorders,
    canDrop: (movingIds, target) =>
      target.kind === 'slot' && customizeDropOrder(ids, movingIds, target.slot) !== null,
    onDrop: (movingIds, target) => {
      const next = target.kind === 'slot' ? customizeDropOrder(ids, movingIds, target.slot) : null
      if (next) onOrderChange?.(next)
    },
  })
  // The handle a keyboard move keeps the focus on, once the rows are in their new order.
  const refocus = useRef<T | null>(null)
  const orderKey = ids.join(' ')
  useLayoutEffect(() => {
    const id = refocus.current
    refocus.current = null
    if (!id || !orderKey) return
    drag.listRef.current
      ?.querySelector<HTMLElement>(`[data-list-drag-row="${id}"] [data-sidebar-customize-grip]`)
      ?.focus()
  }, [orderKey, drag.listRef])
  // Into the list on entering, so Escape and the keys reach it.
  useEffect(() => scroller.current?.focus({ preventScroll: true }), [scroller])

  const move = (event: KeyboardEvent, id: T) => {
    if (!event.altKey || (event.key !== 'ArrowUp' && event.key !== 'ArrowDown')) return
    // Not also the app's Alt+↑ / Alt+↓ (Level above, below): it skips a handled key.
    event.preventDefault()
    event.stopPropagation()
    const next = customizeMovedOrder(ids, id, event.key === 'ArrowUp' ? -1 : 1)
    if (!next) return
    refocus.current = id
    onOrderChange?.(next)
  }

  return (
    <div
      ref={scroller}
      tabIndex={-1}
      className="flex min-h-0 flex-1 flex-col overflow-y-auto outline-none"
      data-sidebar-customize=""
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || drag.drag || event.defaultPrevented) return
        event.preventDefault()
        onDone()
      }}
    >
      <div
        ref={drag.listRef}
        {...drag.listProps}
        role="list"
        aria-label="Sidebar sections"
        className="relative"
      >
        {entries.map(({ id, label, icon: Icon }) => {
          const shown = isShown(id)
          const hint = hints[id]
          const dragging = !!drag.drag?.movingIds.includes(id)
          return (
            <div
              key={id}
              role="listitem"
              data-list-drag-row={id}
              data-sidebar-section-hidden={shown ? undefined : ''}
              onKeyDown={(event) => {
                if (event.key !== ' ' || event.altKey || event.metaKey || event.ctrlKey) return
                if ((event.target as Element).closest('[role="switch"]')) return
                event.preventDefault()
                onShownChange(id, !shown)
              }}
            >
              <TreeRow
                compact
                rowClassName={cn('font-medium', dragging && 'opacity-50')}
                icon={
                  reorders ? (
                    <TreeRowGrip
                      shown
                      isDragging={dragging}
                      handleProps={
                        {
                          role: 'button',
                          tabIndex: 0,
                          'aria-label': `Move ${label}`,
                          'aria-keyshortcuts': 'Alt+ArrowUp Alt+ArrowDown',
                          'data-sidebar-customize-grip': '',
                          onKeyDown: (event: KeyboardEvent) => move(event, id),
                        } as HTMLAttributes<HTMLElement>
                      }
                    />
                  ) : (
                    <Icon aria-hidden="true" />
                  )
                }
                titleContent={
                  <span className="flex min-w-0 items-baseline gap-2 py-1">
                    <span className={cn('truncate', (!shown || hint) && 'text-muted-foreground')}>
                      {label}
                    </span>
                    {hint && (
                      <span className="min-w-0 truncate text-xs font-normal text-muted-foreground">
                        {hint}
                      </span>
                    )}
                  </span>
                }
                trailing={
                  <Switch
                    size="xs"
                    checked={shown}
                    aria-label={`Show ${label}`}
                    onCheckedChange={(checked) => onShownChange(id, checked)}
                  />
                }
                connector={false}
              />
            </div>
          )
        })}
        {drag.drag?.phase === 'dragging' && drag.drag.mark && (
          <InsertionLine mark={drag.drag.mark} />
        )}
        {drag.drag && (
          <DragGhost
            pointer={drag.pointer}
            grab={drag.drag.grab}
            count={drag.drag.movingIds.length}
            settleTo={drag.drag.settleTo}
            onSettled={drag.settled}
            cards={drag.drag.movingIds.flatMap((id) => {
              const entry = byId.get(id)
              if (!entry) return []
              const Icon = entry.icon
              return [<DragCard key={id} icon={<Icon aria-hidden="true" />} name={entry.label} />]
            })}
          />
        )}
      </div>
      <div className="px-2 pt-1">
        <Button variant="ghost" size="sm" onClick={onReset}>
          Reset
        </Button>
      </div>
    </div>
  )
}

/**
 * The cog of a sidebar's header (C2, C3): edit mode; while editing a check, Done. Escape on it
 * leaves edit mode as in the list.
 */
export function SidebarCustomizeToggle({
  editing,
  onEditingChange,
  className,
}: {
  editing: boolean
  onEditingChange: (editing: boolean) => void
  /** The button's size where it sits beside smaller buttons (a sidebar's search field's). */
  className?: string
}) {
  return (
    <IconButton
      variant="ghost"
      size="icon-sm"
      className={className}
      label={editing ? 'Done' : 'Customize sections'}
      aria-pressed={editing}
      data-sidebar-customize-toggle=""
      onClick={() => onEditingChange(!editing)}
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || !editing) return
        event.preventDefault()
        onEditingChange(false)
      }}
    >
      {editing ? <Check /> : <Settings2 />}
    </IconButton>
  )
}
