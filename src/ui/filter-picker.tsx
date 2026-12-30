/**
 * A searchable picker of records with filters on top (the cost book picker's "Filters on top"): the
 * search, then a line of filters (what kind of record: All / Assemblies / Items; which source: All
 * sources / a book), then the records under a heading per source and per group (a book's
 * classification, a family's folder). Pinned sections (Current, Suggested, None) stay on top. A row
 * has an icon, a title, a muted secondary, a trailing text and a check on the chosen one; actions
 * sit under the list. Design-free: the cost book picker and the family picker are this with their
 * records (`cost-book-picker.tsx`, `family-picker.tsx`).
 *
 * The panel (`FilterPickerPanel`) is drawn in a popover under a trigger (`FilterPicker`, the
 * `RecordPicker` looks), in place in a dialog (`inline`), or by a grid's cell editor.
 */
import { ChevronDown } from 'lucide-react'
import { type KeyboardEvent, type ReactElement, type ReactNode, useMemo, useState } from 'react'
import { Button } from './components/button'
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
import { DisabledReasonIcon } from './disabled-reason-icon'
import { Popover, PopoverContent, PopoverTrigger } from './components/popover'
import { PressedButtons } from './components/pressed-buttons'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './components/select'
import type { GridPicker } from './grid/fields'
import { cn } from './lib/utils'
import {
  RECORD_PICKER_LOOK_CLASS,
  type RecordPickerFooter,
  type RecordPickerLook,
  type RecordPickerOption,
  recordMatches,
} from './record-picker'

/** A record of the list: an option with what the filters and headings read. */
export interface FilterPickerRecord extends RecordPickerOption {
  /** What kind of record it is (`assembly`, `item`), for the kind filter. */
  kind?: string
  /** The source it comes from (a book's id), for the source filter and its heading. */
  source?: string
  /** The heading it is listed under within its source (a classification, a folder). */
  group?: string
}

/** A section above the records (Current, Suggested, None): searched and kind-filtered only. */
export interface FilterPickerSection {
  id: string
  heading?: string
  options: readonly FilterPickerRecord[]
}

export interface FilterPickerFilters {
  /** The kinds offered; the All / … buttons show when there are two or more. */
  kinds?: readonly { value: string; label: string }[]
  /** The sources, in their order; the source select shows when there are two or more. */
  sources?: readonly { id: string; name: string }[]
}

export interface FilterPickerPanelProps extends FilterPickerFilters {
  records: readonly FilterPickerRecord[]
  pinned?: readonly FilterPickerSection[]
  value: string
  onPick(value: string, record: FilterPickerRecord): void
  /** The list's accessible name. */
  label: string
  searchPlaceholder?: string
  searchLabel?: string
  emptyText?: string
  footer?:
    | RecordPickerFooter
    | readonly RecordPickerFooter[]
    | ((query: string) => RecordPickerFooter | readonly RecordPickerFooter[])
  /** The search text to start with (a grid cell's typed text). */
  initialQuery?: string
  /** The most records drawn at once; the search narrows the rest. */
  limit?: number
  /** The list's height cap (a class), `max-h-[300px]` by default. */
  listClassName?: string
  autoFocus?: boolean
  /** Keys on the panel (a grid's Tab). */
  onKeyDown?: (event: KeyboardEvent<HTMLDivElement>) => void
  className?: string
}

const ALL = '\u0000all'
// cmdk trims and needs a non-empty value; the prefix keeps sections apart.
const itemValue = (sectionId: string, value: string) => `${sectionId}\u0000${value}`

interface ShownSection {
  id: string
  heading?: string
  /** The source's name drawn above this section: the first of its source, all sources shown. */
  sourceLine?: string
  options: FilterPickerRecord[]
}

/** The sections drawn for the filters and the search, at most `limit` records in all. */
export function filterPickerSections(
  records: readonly FilterPickerRecord[],
  pinned: readonly FilterPickerSection[],
  filters: FilterPickerFilters & { kind: string; source: string; query: string; limit: number },
): { sections: ShownSection[]; hidden: number } {
  const sourceName = new Map((filters.sources ?? []).map((s) => [s.id, s.name]))
  const matches = (option: FilterPickerRecord, heading: string | undefined) =>
    (filters.kind === ALL || option.kind === undefined || option.kind === filters.kind) &&
    recordMatches(filters.query, [
      option.title,
      option.secondary,
      option.display,
      option.group,
      heading,
      option.source ? sourceName.get(option.source) : undefined,
      ...(option.keywords ?? []),
    ])
  let room = filters.limit
  let hidden = 0
  const sections: ShownSection[] = []
  const take = (section: Omit<ShownSection, 'options'>, options: FilterPickerRecord[]) => {
    const kept = options.slice(0, Math.max(room, 0))
    hidden += options.length - kept.length
    room -= kept.length
    if (kept.length) sections.push({ ...section, options: kept })
  }
  // A record whose title is the search, letter case aside, leads its heading's list, so a typed
  // code (`cy`, `03.11`) and Enter take that one rather than the first that contains it.
  const exact = filters.query.trim().toLowerCase()
  const exactFirst = (options: FilterPickerRecord[]) =>
    exact
      ? [
          ...options.filter((option) => option.title.toLowerCase() === exact),
          ...options.filter((option) => option.title.toLowerCase() !== exact),
        ]
      : options
  for (const section of pinned)
    take(
      { id: section.id, heading: section.heading },
      section.options.filter((option) => matches(option, section.heading)),
    )
  // Records by source (in the sources' order, then any other), then by group as first met.
  const order = [...(filters.sources ?? []).map((s) => s.id)]
  for (const record of records)
    if (!order.includes(record.source ?? '')) order.push(record.source ?? '')
  const severalSources = (filters.sources?.length ?? 0) > 1 && filters.source === ALL
  for (const source of order) {
    if (filters.source !== ALL && source !== filters.source) continue
    const mine = records.filter(
      (record) => (record.source ?? '') === source && matches(record, record.group),
    )
    const groups = new Map<string, FilterPickerRecord[]>()
    for (const record of mine) {
      const list = groups.get(record.group ?? '')
      if (list) list.push(record)
      else groups.set(record.group ?? '', [record])
    }
    let first = true
    for (const [group, list] of groups) {
      const before = sections.length
      take(
        {
          id: `${source}\u0000${group}`,
          heading: group || undefined,
          sourceLine: severalSources && first ? (sourceName.get(source) ?? source) : undefined,
        },
        exactFirst(list),
      )
      if (sections.length > before) first = false
    }
  }
  return { sections, hidden }
}

/** The list with its search and filters, for a popover, a dialog or a grid cell. */
export function FilterPickerPanel({
  records,
  pinned = [],
  kinds,
  sources,
  value,
  onPick,
  label,
  searchPlaceholder = 'Search…',
  searchLabel,
  emptyText = 'Nothing found',
  footer,
  initialQuery = '',
  limit = 200,
  listClassName,
  autoFocus,
  onKeyDown,
  className,
}: FilterPickerPanelProps) {
  const [query, setQuery] = useState(initialQuery)
  const [kind, setKind] = useState(ALL)
  const [source, setSource] = useState(ALL)
  const shown = useMemo(
    () => filterPickerSections(records, pinned, { kinds, sources, kind, source, query, limit }),
    [records, pinned, kinds, sources, kind, source, query, limit],
  )
  const current = useMemo(() => {
    for (const section of shown.sections)
      for (const option of section.options)
        if (option.value === value) return itemValue(section.id, value)
    return undefined
  }, [shown, value])
  const built = typeof footer === 'function' ? footer(query) : footer
  const actions: readonly RecordPickerFooter[] = built
    ? Array.isArray(built)
      ? built
      : [built]
    : []
  const kindFilter = (kinds?.length ?? 0) > 1
  const sourceFilter = (sources?.length ?? 0) > 1
  return (
    <Command
      shouldFilter={false}
      defaultValue={current}
      className={cn('rounded-none', className)}
      onKeyDown={onKeyDown}
      data-filter-picker=""
    >
      <CommandInput
        aria-label={searchLabel ?? `Search ${label.toLowerCase()}`}
        placeholder={searchPlaceholder}
        value={query}
        onValueChange={setQuery}
        autoFocus={autoFocus}
      />
      {kindFilter || sourceFilter ? (
        <div className="flex items-center gap-2 border-b border-border/50 px-2 py-1.5">
          {kindFilter ? (
            <PressedButtons
              label="Kind"
              value={kind}
              onValueChange={setKind}
              options={[{ value: ALL, label: 'All' }, ...kinds!]}
            />
          ) : null}
          <span className="flex-1" />
          {sourceFilter ? (
            <Select value={source} onValueChange={setSource}>
              <SelectTrigger
                size="sm"
                aria-label="Source"
                className="h-6 w-auto max-w-48 gap-1 border-0 text-xs shadow-none"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent align="end">
                <SelectItem value={ALL}>All sources</SelectItem>
                {sources!.map((entry) => (
                  <SelectItem key={entry.id} value={entry.id}>
                    {entry.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          ) : null}
        </div>
      ) : null}
      <CommandList label={label} className={listClassName}>
        <CommandEmpty>{emptyText}</CommandEmpty>
        {shown.sections.map((section) => (
          <div key={section.id}>
            {section.sourceLine ? (
              <div
                className="mt-1 border-t border-border/50 px-3 pt-2 pb-0.5 text-[11px] font-semibold tracking-wide text-primary-600 uppercase"
                data-filter-picker-source=""
              >
                {section.sourceLine}
              </div>
            ) : null}
            <CommandGroup heading={section.heading}>
              {section.options.map((option) => (
                <CommandDetailItem
                  key={option.value}
                  value={itemValue(section.id, option.value)}
                  data-option-value={option.value}
                  disabled={option.disabled}
                  icon={option.icon}
                  title={option.title}
                  description={option.description}
                  secondary={option.secondary}
                  trailing={
                    option.trailing ? (
                      <span className="text-xs tabular-nums text-muted-foreground">
                        {option.trailing}
                      </span>
                    ) : undefined
                  }
                  selected={option.value === value}
                  selectionMode="check"
                  onSelect={() => onPick(option.value, option)}
                />
              ))}
            </CommandGroup>
          </div>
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
              disabled={action.disabled}
              onSelect={() => action.onSelect(query)}
            >
              {action.icon}
              {action.label}
              {action.disabled && <DisabledReasonIcon reason={action.reason} className="ml-auto" />}
            </CommandItem>
          ))}
        </CommandGroup>
      )}
    </Command>
  )
}

export interface FilterPickerProps
  extends Omit<FilterPickerPanelProps, 'onPick' | 'label' | 'autoFocus' | 'onKeyDown'> {
  onValueChange(value: string, record: FilterPickerRecord): void
  'aria-label': string
  placeholder?: string
  look?: RecordPickerLook
  /** Drawn in place (a dialog's list), with no trigger. */
  inline?: boolean
  disabled?: boolean
  invalid?: boolean
  id?: string
  contentClassName?: string
  /** A trigger of the caller's own, in place of the look's button. */
  trigger?: ReactElement
  /** Text at the trigger's end (the chosen record's book). */
  triggerHint?: ReactNode
}

/** The trigger (the `RecordPicker` looks) and the panel in its popover, or the panel in place. */
export function FilterPicker({
  onValueChange,
  'aria-label': label,
  placeholder = 'Choose…',
  look = 'field',
  inline,
  disabled,
  invalid,
  id,
  className,
  contentClassName,
  trigger,
  triggerHint,
  footer,
  ...panel
}: FilterPickerProps) {
  const [open, setOpen] = useState(false)
  const current = useMemo(() => {
    for (const section of panel.pinned ?? [])
      for (const option of section.options) if (option.value === panel.value) return option
    return panel.records.find((option) => option.value === panel.value)
  }, [panel.pinned, panel.records, panel.value])
  const choose = (next: string, record: FilterPickerRecord) => {
    setOpen(false)
    if (next !== panel.value) onValueChange(next, record)
  }
  // A footer action closes the popover before it runs.
  const closingFooter = (query: string) => {
    const built = typeof footer === 'function' ? footer(query) : footer
    const list: readonly RecordPickerFooter[] = built
      ? Array.isArray(built)
        ? built
        : [built]
      : []
    return list.map((action) => ({
      ...action,
      onSelect: (text: string) => {
        setOpen(false)
        action.onSelect(text)
      },
    }))
  }
  if (inline)
    return (
      <FilterPickerPanel
        {...panel}
        footer={footer}
        label={label}
        className={cn('rounded-md border', className)}
        onPick={(next, record) => {
          if (next !== panel.value) onValueChange(next, record)
        }}
      />
    )
  return (
    <Popover open={open} onOpenChange={setOpen}>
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
            data-filter-picker-trigger=""
            className={cn(
              'justify-start gap-2 text-xs font-normal',
              RECORD_PICKER_LOOK_CLASS[look],
              className,
            )}
          >
            {current?.icon}
            <span
              className={cn(
                'min-w-0 flex-1 truncate text-left',
                !current && 'text-muted-foreground',
              )}
            >
              {current ? (current.display ?? current.title) : placeholder}
            </span>
            {current && triggerHint ? (
              <span className="shrink-0 text-[11px] text-muted-foreground">{triggerHint}</span>
            ) : null}
            <ChevronDown className="size-3.5 shrink-0 opacity-50" />
          </Button>
        )}
      </PopoverTrigger>
      <PopoverContent
        align="start"
        className={cn(
          'w-(--radix-popover-trigger-width) min-w-96 max-w-[32rem] p-0',
          contentClassName,
        )}
      >
        <FilterPickerPanel {...panel} footer={closingFooter} label={label} onPick={choose} />
      </PopoverContent>
    </Popover>
  )
}

/** A grid choice column's picker built from the filter picker's records (`GridField.picker`). */
export interface FilterGridPicker extends GridPicker, FilterPickerFilters {
  records: readonly FilterPickerRecord[]
  pinned?(rowId: string, value: string | null): readonly FilterPickerSection[]
  /** The list's accessible name. */
  label: string
  searchPlaceholder?: string
}

/** The filter picker as a grid column's list: Tab takes the highlighted row and moves across. */
export function filterGridPicker(config: Omit<FilterGridPicker, 'render'>): FilterGridPicker {
  return {
    ...config,
    render: (editor) => (
      <FilterPickerPanel
        autoFocus
        label={config.label}
        searchPlaceholder={config.searchPlaceholder}
        records={config.records}
        pinned={config.pinned?.(editor.rowId, editor.value)}
        kinds={config.kinds}
        sources={config.sources}
        value={editor.value ?? ''}
        initialQuery={editor.initialQuery}
        onPick={(value) => editor.onPick(value)}
        onKeyDown={(event) => {
          if (event.key !== 'Tab') return
          const value = event.currentTarget
            .querySelector<HTMLElement>('[cmdk-item][data-selected=true][data-option-value]')
            ?.getAttribute('data-option-value')
          if (value === null || value === undefined) return
          event.preventDefault()
          editor.onTab(value, event.shiftKey)
        }}
      />
    ),
  }
}
