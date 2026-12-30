/**
 * A section header's Add button opening a searchable checklist (the `AddFieldButton` pattern of
 * the estimator's view editor, with checkboxes): every option, ticked when it is in the list the
 * section shows below. A click or Enter ticks or unticks a row and the popover stays open, so
 * several are changed in one visit; the section's rows remove them too. The list itself
 * (`ChecklistPanel`) is also a grid cell's picker (`checklistGridPicker`).
 */
import { Plus } from 'lucide-react'
import { type KeyboardEvent, useState } from 'react'
import { Button } from './components/button'
import {
  Command,
  CommandDetailItem,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandList,
} from './components/command'
import { Popover, PopoverContent, PopoverTrigger } from './components/popover'
import { DisabledReasonIcon } from './disabled-reason-icon'
import type { GridPicker } from './grid/fields'

export interface ChecklistOption {
  id: string
  title: string
  /** Muted text after the title. */
  secondary?: string
  checked: boolean
  /** Why the row cannot be toggled (the warning icon's text); absent on an enabled row. */
  reason?: string
}

/** The searchable list of checkboxes. A toggle keeps the focus in the search and the list open. */
export function ChecklistPanel({
  options,
  onToggle,
  label,
  noun,
  emptyText,
  reason,
  autoFocus,
  onKeyDown,
}: {
  options: readonly ChecklistOption[]
  onToggle(id: string, checked: boolean): void
  /** The list's accessible name. */
  label: string
  /** What the list holds, plural ("columns"): the search field and the empty text. */
  noun: string
  /** The text of a list with no options at all. */
  emptyText?: string
  /** Why no row can be toggled: shown above the list, every row disabled. */
  reason?: string
  autoFocus?: boolean
  onKeyDown?: (event: KeyboardEvent<HTMLDivElement>) => void
}) {
  return (
    <Command onKeyDown={onKeyDown} data-checklist-picker="">
      <CommandInput
        aria-label={`Search ${noun}`}
        placeholder={`Search ${noun}…`}
        autoFocus={autoFocus}
      />
      {reason ? (
        <p className="m-0 px-3 py-1.5 text-xs text-muted-foreground" data-checklist-reason="">
          {reason}
        </p>
      ) : null}
      <CommandList label={label} aria-multiselectable>
        <CommandEmpty>
          {options.length ? `No matching ${noun}.` : (emptyText ?? `No ${noun}.`)}
        </CommandEmpty>
        <CommandGroup>
          {options.map((option) => (
            <CommandDetailItem
              key={option.id}
              value={`option\u0000${option.id}`}
              keywords={[option.title]}
              data-option-value={option.id}
              title={option.title}
              secondary={option.secondary}
              disabled={!!reason || !!option.reason}
              selected={option.checked}
              selectionMode="checkbox"
              aria-checked={option.checked}
              trailing={<DisabledReasonIcon reason={option.reason} />}
              onMouseDown={(event) => event.preventDefault()}
              onSelect={() => onToggle(option.id, !option.checked)}
            />
          ))}
        </CommandGroup>
      </CommandList>
    </Command>
  )
}

/** What `checklistGridPicker` shows for a row, read from the row's current data on every render. */
export interface ChecklistGridRow {
  options: readonly ChecklistOption[]
  /** The cell's current text: Tab leaves the cell with it, so it writes nothing. */
  text: string
  emptyText?: string
  reason?: string
}

/**
 * A text column's picker (`GridField.picker`) of several values: a checkbox per option, the list
 * open through any number of toggles. `onToggle` writes each one itself, and `row` shows the result.
 * Escape or a click away leaves the cell, Tab moves across.
 */
export function checklistGridPicker(config: {
  label: string
  noun: string
  row(rowId: string): ChecklistGridRow
  onToggle(rowId: string, id: string, checked: boolean): void
}): GridPicker {
  return {
    render: (editor) => {
      const { text, ...row } = config.row(editor.rowId)
      return (
        <ChecklistPanel
          autoFocus
          label={config.label}
          noun={config.noun}
          {...row}
          onToggle={(id, checked) => config.onToggle(editor.rowId, id, checked)}
          onKeyDown={(event) => {
            if (event.key !== 'Tab') return
            event.preventDefault()
            editor.onTab(text, event.shiftKey)
          }}
        />
      )
    },
  }
}

export function ChecklistAddButton({
  options,
  onToggle,
  'aria-label': label,
  noun,
  disabled,
  onOpenChange,
}: {
  options: readonly ChecklistOption[]
  onToggle(id: string, checked: boolean): void
  'aria-label': string
  /** What the list holds, plural ("columns"): the search field and the empty text. */
  noun: string
  disabled?: boolean
  /** The popover opened or closed: a caller that drafts its ticks writes them on close. */
  onOpenChange?: (open: boolean) => void
}) {
  const [open, setOpen] = useState(false)
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next)
        onOpenChange?.(next)
      }}
    >
      <PopoverTrigger asChild>
        <Button variant="ghost" size="xs" aria-label={label} disabled={disabled || !options.length}>
          <Plus aria-hidden="true" /> Add
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-64 p-0">
        <ChecklistPanel options={options} onToggle={onToggle} label={label} noun={noun} />
      </PopoverContent>
    </Popover>
  )
}
