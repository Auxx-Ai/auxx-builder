import { useMemo, useState } from 'react'
import type { IconId } from '../model/icon-ids'
import type { ActionCapability } from '../editor/actions/action-capability'
import { StatusBarItem } from '../shell/ui/status-bar'
import { Popover, PopoverContent, PopoverTrigger } from './components/popover'
import { selectionTreeKinds } from './selection-tree/model'
import {
  SelectionMenuFooter,
  type SelectionMenuFooterProps,
  SelectionTree,
} from './selection-tree/selection-tree'
import type { SelectionTreeKind } from './selection-tree/types'

export { SelectionMenuFooter, type SelectionMenuFooterProps }

export interface SelectionMenuProps<V extends string = string> {
  ids: readonly string[]
  invisibleCount?: number
  /** The trigger's visible text; default "N selected" (the PDF's "N markups selected"). */
  summary?: string
  /** Pre-built category entries (e.g. Common + kinds); when given, replaces `kindLabel` grouping. */
  entries?: readonly SelectionTreeKind<V>[]
  /** Active category focus when `entries` and `onChoose` are supplied (unified mode). */
  value?: V
  /** Focuses a category in the selection bar / inspector without changing selection. */
  onChoose?: (value: V) => void
  /** Display name of a selection id (a record, or a segment of one). */
  label: (id: string) => string
  /** The group a selection id is listed under: its kind, in the plural ("Walls"). */
  kindLabel: (id: string) => string
  /** The type row an id sits under when its kind's items have several types (SP1, Q2). */
  typeLabel?: (id: string) => string | undefined
  /** The icon of an id's kind row. */
  kindIconId?: (id: string) => IconId | null | undefined
  /** Pre-highlights item `id` in the canvas while its row is hovered; null when it leaves (SP5). */
  onHover?: (id: string | null) => void
  deletion: ActionCapability
  onToggle: (ids: readonly string[], selected: boolean) => void
  /** Replaces the selection with just `ids` (hover "Only" action on a kind or type row). */
  onOnly?: (ids: readonly string[]) => void
  onDelete?: () => void
  onClear: () => void
}

/**
 * The status bar's "N selected": the selected items as a `SelectionTree` in unified mode (when
 * category `entries`, `value`, and `onChoose` are provided) or membership mode (kinds with their
 * icon and tri-state checkbox, a type level for kinds with several types, the items), then Delete
 * selected and Clear selection (SP1, SP7). The rows are snapshotted when the menu opens, so an
 * unchecked item stays listed until the menu closes.
 */
export function SelectionMenu<V extends string = string>({
  ids,
  invisibleCount = 0,
  summary,
  entries,
  value,
  onChoose,
  label,
  kindLabel,
  typeLabel,
  kindIconId,
  onHover,
  deletion,
  onToggle,
  onOnly,
  onDelete,
  onClear,
}: SelectionMenuProps<V>) {
  const [open, setOpen] = useState(false)
  const [rows, setRows] = useState<readonly string[]>([])
  const [entrySnapshot, setEntrySnapshot] = useState<readonly SelectionTreeKind<V>[]>([])
  const selected = useMemo(() => new Set(ids), [ids])
  // Read once per opening: the callers pass new functions every render.
  const derivedKinds = useMemo(
    () => selectionTreeKinds(rows, { label, kindLabel, typeLabel, kindIconId }),
    [rows],
  )
  const close = () => setOpen(false)
  const footer = (
    <SelectionMenuFooter
      count={ids.length}
      deletion={deletion}
      onDelete={onDelete}
      onClear={onClear}
      onAction={close}
    />
  )
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        if (next) {
          if (entries) setEntrySnapshot(entries)
          else setRows(ids)
        }
        setOpen(next)
      }}
    >
      <PopoverTrigger asChild>
        <StatusBarItem
          aria-label={`${ids.length} selected${invisibleCount ? `, ${invisibleCount} invisible in this view` : ''}, show selection`}
        >
          {summary ?? `${ids.length} selected`}
          {invisibleCount > 0 && (
            <span data-invisible-selection-count={invisibleCount}>
              {' '}
              · {invisibleCount} invisible
            </span>
          )}
        </StatusBarItem>
      </PopoverTrigger>
      <PopoverContent
        side="top"
        align="end"
        className="w-72 gap-0 p-1"
        aria-label="Selection"
        // Escape closes the menu only; the editor's Escape would also clear the selection.
        onEscapeKeyDown={(event) => event.stopPropagation()}
      >
        {open &&
          (entries && value !== undefined && onChoose ? (
            <SelectionTree
              mode="unified"
              kinds={entrySnapshot}
              value={value}
              selected={selected}
              onChoose={onChoose}
              onToggle={onToggle}
              onOnly={onOnly}
              onHover={onHover}
              footer={footer}
            />
          ) : (
            <SelectionTree
              mode="membership"
              kinds={entries ? entrySnapshot : derivedKinds}
              selected={selected}
              onToggle={onToggle}
              onOnly={onOnly}
              onHover={onHover}
              footer={footer}
            />
          ))}
      </PopoverContent>
    </Popover>
  )
}
