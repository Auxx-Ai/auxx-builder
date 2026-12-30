/**
 * A searchable picker of records grouped by source: the `TypeSelect` pattern (`Popover` +
 * `Command`) without the design model, for lists too long for a select (assemblies and items of
 * several books, lines, bid items, estimates). The trigger is a `combobox` button that shows the
 * chosen record; the list has a search field, a heading per source, a `CommandDetailItem` per
 * record (title, a muted secondary such as the code, unit or cost, a check on the chosen one,
 * optional row actions shown on the row's hover, its highlight or keyboard focus) and an optional
 * footer action. Design-free.
 *
 * The search is the picker's own (every word of the query in the title, secondary, keywords or
 * group), and at most `limit` records are drawn, with a note to type more: cmdk's own filter
 * would score thousands of items on every key.
 */
import { ChevronDown } from 'lucide-react'
import { type ReactElement, type ReactNode, useMemo, useRef, useState } from 'react'
import { Button } from './components/button'
import { IconButton } from './components/icon-button'
import {
  Command,
  CommandDetailItem,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  COMMAND_FOOTER_CLASS,
} from './components/command'
import { Popover, PopoverContent, PopoverTrigger } from './components/popover'
import { selectTriggerVariants } from './components/select'
import { DATA_TABLE_CONTROL_CELL_CLASS } from './data-table-cells'
import { DisabledReasonIcon } from './disabled-reason-icon'
import { cn } from './lib/utils'

export interface RecordPickerOption {
  /** The record's value; `''` is a legitimate choice (for example "No bid item"). */
  value: string
  /** The row's title (the record's code and name, or a sentence such as "Typed formula"). */
  title: string
  /** A muted text after the title: a code, unit or cost. Searched too. */
  secondary?: string
  /** A right-aligned muted text (a count or a total). */
  trailing?: string
  /** A small mark after the title and secondary (a lock icon, a badge); not searched. */
  adornment?: ReactNode
  /** What the trigger shows when this record is chosen; defaults to the title. */
  display?: string
  /** Further words the search finds the record by. */
  keywords?: readonly string[]
  /** Help shown through an icon next to the title. */
  description?: string
  disabled?: boolean
  icon?: ReactNode
  /** Further attributes of the row (`data-*`, `aria-*`), for what finds it by them. */
  itemProps?: Readonly<Record<string, string | undefined>>
  /**
   * Icon buttons at the row's end (Edit, Duplicate), shown on hover, on the highlighted row and
   * always on a device without hover. Pressing one runs it without choosing the row; the list
   * closes when `closes` is set.
   */
  actions?: readonly RecordPickerRowAction[]
}

/** One icon button of a row (`RecordPickerOption.actions`). */
export interface RecordPickerRowAction {
  /** The button's accessible name and tooltip. */
  label: string
  icon: ReactNode
  onSelect: () => void
  /** Why it is unavailable: the button is disabled and the tooltip says this. */
  disabledReason?: string
  /** The list closes before the action runs (an action that leaves the page). */
  closes?: boolean
  data?: Readonly<Record<`data-${string}`, string>>
}

export interface RecordPickerGroup {
  id: string
  /** The source's heading ("This estimate", a book's name); none for an ungrouped list. */
  heading?: string
  options: readonly RecordPickerOption[]
}

export interface RecordPickerFooter {
  label: string
  icon?: ReactNode
  disabled?: boolean
  /** Why a disabled action is unavailable: a warning icon at the row's end with it in a tooltip. */
  reason?: string
  /** Runs with the search field's text ("Create category" names the new one by it). */
  onSelect(query: string): void
  /** Further attributes of the row (`data-*`), for what finds it by them. */
  itemProps?: Readonly<Record<string, string | undefined>>
}

/** The trigger's look: a field (in a `FieldPanelRow`), a table cell, or a bar select (UI2). */
export type RecordPickerLook = 'field' | 'cell' | 'bar'

/** The trigger classes of each look; a picker of its own (`PeoplePicker`) takes the same. */
export const RECORD_PICKER_LOOK_CLASS: Record<RecordPickerLook, string> = {
  field: 'builder-field-input w-full min-w-0 px-2',
  // The chevron shows with the hover, so a row of cells reads as values (as `SelectCell`).
  cell: cn(
    DATA_TABLE_CONTROL_CELL_CLASS,
    'w-full [&>svg]:opacity-0 hover:[&>svg]:opacity-50 focus-visible:[&>svg]:opacity-50 data-[state=open]:[&>svg]:opacity-50',
  ),
  bar: cn(selectTriggerVariants({ size: 'sm' }), 'font-normal'),
}

/** Every word of `query` in one of `texts` (case-insensitive). */
export function recordMatches(query: string, texts: readonly (string | undefined)[]): boolean {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  if (!words.length) return true
  const haystack = texts.filter(Boolean).join('\n').toLowerCase()
  return words.every((word) => haystack.includes(word))
}

/** The groups narrowed to `query`, at most `limit` options in all; `hidden` is what was cut. */
export function filterRecordGroups(
  groups: readonly RecordPickerGroup[],
  query: string,
  limit: number,
): { groups: RecordPickerGroup[]; hidden: number } {
  let room = limit
  let hidden = 0
  const shown: RecordPickerGroup[] = []
  for (const group of groups) {
    const matching = group.options.filter((option) =>
      recordMatches(query, [
        option.title,
        option.secondary,
        option.display,
        group.heading,
        ...(option.keywords ?? []),
      ]),
    )
    const kept = matching.slice(0, Math.max(room, 0))
    hidden += matching.length - kept.length
    room -= kept.length
    if (kept.length) shown.push({ ...group, options: kept })
  }
  return { groups: shown, hidden }
}

/**
 * Options tagged with their group's heading, as groups in the order the headings first appear
 * (an empty heading is an ungrouped run).
 */
export function groupRecords(
  options: readonly (RecordPickerOption & { group: string })[],
): RecordPickerGroup[] {
  const groups = new Map<string, RecordPickerOption[]>()
  for (const { group, ...option } of options) {
    const list = groups.get(group)
    if (list) list.push(option)
    else groups.set(group, [option])
  }
  return [...groups].map(([heading, list]) => ({
    id: heading || 'records',
    heading: heading || undefined,
    options: list,
  }))
}

// cmdk trims and needs a non-empty value; the prefix keeps `''` and spaces apart.
const itemValue = (groupId: string, value: string) => `${groupId}\u0000${value}`

export function RecordPicker({
  groups: triggerGroups,
  getMenuGroups,
  value,
  onValueChange,
  'aria-label': label,
  placeholder = 'Choose…',
  searchPlaceholder = 'Search…',
  searchLabel,
  emptyText = 'Nothing found',
  footer,
  look = 'field',
  limit = 200,
  disabled,
  invalid,
  id,
  className,
  contentClassName,
  side,
  header,
  trigger,
  leaveFocusOnChoose = false,
  onCloseAutoFocus,
  reportUnchanged = false,
  triggerData,
}: {
  groups: readonly RecordPickerGroup[]
  /** For expensive lists, supply just the trigger choice in groups and build the full menu on open. */
  getMenuGroups?: () => readonly RecordPickerGroup[]
  value: string
  onValueChange(value: string): void
  /** The trigger's accessible name (a field label or a bar select's name). */
  'aria-label': string
  /** The trigger's text when no option has `value`. */
  placeholder?: string
  searchPlaceholder?: string
  /** The search field's name; defaults to "Search {aria-label}". */
  searchLabel?: string
  emptyText?: string
  /**
   * Actions under the list ("New lookup table…"), always shown; or built from the search ("Create
   * category "Podium"", then "Edit categories…").
   */
  footer?:
    | RecordPickerFooter
    | readonly RecordPickerFooter[]
    | ((query: string) => RecordPickerFooter | readonly RecordPickerFooter[])
  look?: RecordPickerLook
  /** The most options drawn at once; the search narrows the rest. */
  limit?: number
  disabled?: boolean
  invalid?: boolean
  id?: string
  className?: string
  contentClassName?: string
  /** The side the list opens on (a toolbar at the foot of the view: `top`). */
  side?: 'top' | 'bottom'
  /** Controls above the search field (a kind filter). */
  header?: ReactNode
  /**
   * A trigger of the caller's own (a status bar item, a toolbar button), in place of the look's
   * button; it names itself and shows the choice. `look`, `placeholder` and `className` are unused.
   */
  trigger?: ReactElement
  /**
   * A choice or footer action leaves the focus off the trigger (a toolbar button: the canvas keys
   * work next and the focus does not show its tooltip again). Escape still gives it back.
   */
  leaveFocusOnChoose?: boolean
  /** Where the focus goes when the list closes; default back to the trigger. */
  onCloseAutoFocus?: (event: Event) => void
  /**
   * Also report a choice equal to `value` (a field whose value may be inherited: choosing it again
   * makes it the field's own). Off by default: callers hear about changes only.
   */
  reportUnchanged?: boolean
  /** Further attributes of the look's trigger (`data-*`), for what reads the choice off it. */
  triggerData?: Readonly<Record<`data-${string}`, string>>
}) {
  const [open, setOpen] = useState(false)
  const chosen = useRef(false)
  const [query, setQuery] = useState('')
  const groups = useMemo(
    () => (open && getMenuGroups ? getMenuGroups() : triggerGroups),
    [open, getMenuGroups, triggerGroups],
  )
  const current = useMemo(() => {
    for (const group of groups)
      for (const option of group.options) if (option.value === value) return { group, option }
    return undefined
  }, [groups, value])
  const shown = useMemo(
    () => (open ? filterRecordGroups(groups, query, limit) : { groups: [], hidden: 0 }),
    [open, groups, query, limit],
  )
  const built = typeof footer === 'function' ? footer(query) : footer
  const actions: readonly RecordPickerFooter[] = built
    ? Array.isArray(built)
      ? built
      : [built]
    : []
  const choose = (next: string) => {
    chosen.current = true
    setOpen(false)
    setQuery('')
    if (next !== value || reportUnchanged) onValueChange(next)
  }
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next)
        if (!next) setQuery('')
      }}
    >
      <PopoverTrigger asChild>
        {trigger ?? (
          <Button
            type="button"
            role="combobox"
            aria-expanded={open}
            aria-label={label}
            aria-invalid={invalid || undefined}
            variant="transparent"
            size="sm"
            id={id}
            disabled={disabled}
            data-record-picker=""
            {...triggerData}
            className={cn(
              'justify-start gap-2 text-xs font-normal',
              RECORD_PICKER_LOOK_CLASS[look],
              className,
            )}
          >
            {current?.option.icon}
            <span
              className={cn(
                'min-w-0 flex-1 truncate text-left',
                !current && 'text-muted-foreground',
              )}
            >
              {current ? (current.option.display ?? current.option.title) : placeholder}
            </span>
            <ChevronDown className="size-3.5 shrink-0 opacity-50" />
          </Button>
        )}
      </PopoverTrigger>
      <PopoverContent
        align="start"
        side={side}
        className={cn(
          'w-(--radix-popover-trigger-width) min-w-72 max-w-[32rem] p-0',
          contentClassName,
        )}
        onCloseAutoFocus={(event) => {
          if (chosen.current && leaveFocusOnChoose) event.preventDefault()
          onCloseAutoFocus?.(event)
          chosen.current = false
        }}
      >
        <Command
          shouldFilter={false}
          defaultValue={current ? itemValue(current.group.id, value) : undefined}
        >
          {header}
          <CommandInput
            aria-label={searchLabel ?? `Search ${label.toLowerCase()}`}
            placeholder={searchPlaceholder}
            value={query}
            onValueChange={setQuery}
          />
          <CommandList label={label}>
            <CommandEmpty>{emptyText}</CommandEmpty>
            {shown.groups.map((group) => (
              <CommandGroup key={group.id} heading={group.heading}>
                {group.options.map((option) => (
                  <CommandDetailItem
                    key={option.value}
                    value={itemValue(group.id, option.value)}
                    data-option-value={option.value}
                    {...option.itemProps}
                    disabled={option.disabled}
                    icon={option.icon}
                    title={option.title}
                    description={option.description}
                    secondary={
                      option.adornment ? (
                        <span className="flex min-w-0 items-center gap-1">
                          {option.secondary && <span className="truncate">{option.secondary}</span>}
                          {option.adornment}
                        </span>
                      ) : (
                        option.secondary
                      )
                    }
                    trailing={
                      option.trailing ? (
                        <span className="text-xs tabular-nums text-muted-foreground">
                          {option.trailing}
                        </span>
                      ) : undefined
                    }
                    actions={
                      option.actions?.length ? (
                        <RowActionButtons
                          actions={option.actions}
                          close={() => {
                            chosen.current = true
                            setOpen(false)
                            setQuery('')
                          }}
                        />
                      ) : undefined
                    }
                    selected={option.value === value}
                    selectionMode="check"
                    onSelect={() => choose(option.value)}
                  />
                ))}
              </CommandGroup>
            ))}
            {shown.hidden > 0 && (
              <p className="m-0 px-3 py-1.5 text-xs text-muted-foreground" role="status">
                {shown.hidden} more; type to narrow the list.
              </p>
            )}
          </CommandList>
          {actions.length > 0 && (
            <CommandGroup forceMount className={COMMAND_FOOTER_CLASS}>
              {actions.map((action, index) => (
                <CommandItem
                  key={action.label}
                  forceMount
                  value={`\u0000footer${index}`}
                  {...action.itemProps}
                  disabled={action.disabled}
                  onSelect={() => {
                    chosen.current = true
                    setOpen(false)
                    setQuery('')
                    action.onSelect(query)
                  }}
                >
                  {action.icon}
                  {action.label}
                  {action.disabled && (
                    <DisabledReasonIcon reason={action.reason} className="ml-auto" />
                  )}
                </CommandItem>
              ))}
            </CommandGroup>
          )}
        </Command>
      </PopoverContent>
    </Popover>
  )
}

/**
 * A row's icon buttons. A press neither chooses the row (the click stops here) nor reaches the
 * list's keyboard handling (Enter and Space on a focused button stay with it).
 */
function RowActionButtons({
  actions,
  close,
}: {
  actions: readonly RecordPickerRowAction[]
  close: () => void
}) {
  return actions.map((action) => (
    <IconButton
      key={action.label}
      type="button"
      size="icon-2xs"
      label={action.label}
      wrap
      side="top"
      {...(action.disabledReason !== undefined && { disabledReason: action.disabledReason })}
      {...action.data}
      onPointerDown={(event) => event.stopPropagation()}
      onClick={(event) => {
        event.preventDefault()
        event.stopPropagation()
        if (action.closes) close()
        action.onSelect()
      }}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') event.stopPropagation()
      }}
    >
      {action.icon}
    </IconButton>
  ))
}
