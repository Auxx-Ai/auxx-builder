/**
 * The category filter of a mixed selection ("Common (7)", "Beams (3)", ...): in the combined
 * inspector's heading and, compact, in the selection bar. Both read and set the shared
 * `useInspectorCategoryFilter` state, so a change in one shows in the other.
 *
 * A popover holding the `SelectionTree` in category mode: a kind row chooses the category and
 * closes; a kind with `items` expands to them when `onNarrow` is given, an item click narrowing the
 * selection to it. Without `onNarrow` the kinds stay plain rows: an item row that did nothing on a
 * click would read as broken, so `onHover` alone does not list them. Entries without items (the
 * Estimator's) are plain rows.
 */
import { ChevronDown } from 'lucide-react'
import { useState } from 'react'
import { Popover, PopoverContent, PopoverTrigger } from '../components/popover'
import { selectTriggerVariants } from '../components/select'
import { cn } from '../lib/utils'
import {
  openSelectionFilterPopover,
  type SelectionFilterScope,
} from '../selection-tree/filter-popover'
import { SelectionTree } from '../selection-tree/selection-tree'
import type { CategoryFilterEntry } from './category-filter-entry'

/** `C`: the categories (the design's, or the PDF selection bar's own). */
export interface CategoryFilterSelectProps<C extends string> {
  /** When set, opens the shared unconditionally-mounted `SelectionFilterPopover` so unchecking all items never closes it. */
  scope?: SelectionFilterScope
  entries: readonly CategoryFilterEntry<C>[]
  value: C
  onChange: (category: C) => void
  /** Current selected ids; when passed with `onToggle`, shows checkboxes for live filtering. */
  selected?: ReadonlySet<string>
  /** Adds or removes `ids` from the selection live while the popover stays open. */
  onToggle?: (ids: readonly string[], selected: boolean) => void
  /** Replaces the selection with just `ids` (hover "Only" action on a kind or type row). */
  onOnly?: (ids: readonly string[]) => void
  /** Narrows the selection to item `id` (a click on an item row of an expanded kind, SP1 mode B). */
  onNarrow?: (id: string) => void
  /** Pre-highlights item `id` in the canvas while its row is hovered; null when it leaves (SP5). */
  onHover?: (id: string | null) => void
  /** `xs` for the selection bar's compact copy. */
  size?: 'xs' | 'sm'
  className?: string
}

export function CategoryFilterSelect<C extends string>({
  scope,
  entries,
  value,
  onChange,
  selected,
  onToggle,
  onOnly,
  onNarrow,
  onHover,
  size = 'sm',
  className,
}: CategoryFilterSelectProps<C>) {
  const [open, setOpen] = useState(false)
  const [snapshot, setSnapshot] = useState(entries)
  const current = entries.find((entry) => entry.value === value)
  const unified = !!(selected && onToggle)
  if (scope && unified) {
    return (
      <button
        type="button"
        className={cn(selectTriggerVariants({ size }), 'gap-1', className)}
        aria-label="Edit category"
        data-category-filter=""
        onClick={(event) => {
          const rect = event.currentTarget.getBoundingClientRect()
          openSelectionFilterPopover(scope, {
            anchor: { x: rect.left, y: rect.bottom },
            side: 'bottom',
            align: 'start',
            closeOnChoose: true,
          })
        }}
      >
        <span className="min-w-0 truncate">{current?.label}</span>
        <ChevronDown aria-hidden="true" className="size-4 shrink-0 opacity-50" />
      </button>
    )
  }
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        if (next) setSnapshot(entries)
        setOpen(next)
      }}
    >
      <PopoverTrigger asChild>
        <button
          type="button"
          className={cn(selectTriggerVariants({ size }), 'gap-1', className)}
          aria-label="Edit category"
          data-category-filter=""
        >
          <span className="min-w-0 truncate">{current?.label}</span>
          <ChevronDown aria-hidden="true" className="size-4 shrink-0 opacity-50" />
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        className={cn('gap-0 p-1', unified ? 'w-72' : 'w-64')}
        aria-label="Edit category"
        // Escape closes the list only; the editor's Escape would also clear the selection.
        onEscapeKeyDown={(event) => event.stopPropagation()}
      >
        {open &&
          (selected && onToggle ? (
            <SelectionTree
              mode="unified"
              kinds={snapshot}
              value={value}
              selected={selected}
              onToggle={onToggle}
              onOnly={onOnly}
              onChoose={(next) => {
                setOpen(false)
                if (next !== value) onChange(next)
              }}
              onHover={onHover}
            />
          ) : (
            <SelectionTree
              mode="category"
              kinds={entries}
              value={value}
              onChoose={(next) => {
                setOpen(false)
                if (next !== value) onChange(next)
              }}
              onNarrow={
                onNarrow &&
                ((id) => {
                  setOpen(false)
                  onNarrow(id)
                })
              }
              onHover={onHover}
            />
          ))}
      </PopoverContent>
    </Popover>
  )
}
