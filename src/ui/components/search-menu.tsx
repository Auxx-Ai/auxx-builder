import { ChevronDown } from 'lucide-react'
import { type ComponentProps, type ReactNode, useState } from 'react'
import { cn } from '../lib/utils'
import { Button } from './button'
import {
  Command,
  CommandDetailItem,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
  COMMAND_FOOTER_CLASS,
} from './command'
import { Popover, PopoverContent, PopoverTrigger } from './popover'
import { SimpleTooltip } from './tooltip'

export interface SearchMenuOption {
  id: string
  name: string
  /** Shown checked (several) or as the one chosen (one). */
  checked: boolean
  /** The heading it lists under (a filter's field); options of one group come together. */
  group?: string
  disabled?: boolean
}

/** A command under the list (Clear filter): always shown, whatever the search or the scroll. */
export interface SearchMenuAction {
  label: string
  disabled?: boolean
  onSelect(): void
}

/**
 * The menu of a header bar's longer lists (the grids' Columns, the filters, a pick of a sheet, a
 * set or a breakdown): a search field over the list, under the `trigger` button. `several`: a
 * checklist that stays open, so several are toggled in one visit; else one choice, which closes
 * the menu. `all` is an "All …" entry first (checked when nothing is filtered out); options with a
 * `group` list under its heading, the search matching the heading too; `actions` sit under the
 * list (outside its scroll). Short fixed lists stay plain dropdowns.
 */
export function SearchMenu({
  trigger,
  label,
  noun,
  heading,
  several = false,
  options,
  all,
  actions,
  onPick,
  align = 'end',
  tooltip,
}: {
  /** The button that opens the menu (`asChild`). */
  trigger: ReactNode
  /** The list's accessible name. */
  label: string
  /** What the list holds, plural ("columns"): the search field and the empty text. */
  noun: string
  /** A line over the options without a group. */
  heading?: string
  several?: boolean
  options: readonly SearchMenuOption[]
  all?: { label: string; checked: boolean; onAll(): void }
  actions?: readonly SearchMenuAction[]
  onPick(id: string): void
  align?: 'start' | 'center' | 'end'
  /** The trigger's tooltip (an icon trigger names itself here); it hides while the menu is open. */
  tooltip?: string
}) {
  const [open, setOpen] = useState(false)
  const close = () => {
    if (!several) setOpen(false)
  }
  // The groups in the order their first option comes.
  const groups = new Map<string | undefined, SearchMenuOption[]>()
  for (const option of options) {
    const list = groups.get(option.group)
    if (list) list.push(option)
    else groups.set(option.group, [option])
  }
  return (
    <Popover open={open} onOpenChange={setOpen}>
      {tooltip ? (
        <SimpleTooltip content={tooltip} allowInteraction closeOnClick>
          <PopoverTrigger asChild>{trigger}</PopoverTrigger>
        </SimpleTooltip>
      ) : (
        <PopoverTrigger asChild>{trigger}</PopoverTrigger>
      )}
      <PopoverContent align={align} className="w-64 p-0">
        <Command>
          <CommandInput aria-label={`Search ${noun}`} placeholder={`Search ${noun}…`} />
          <CommandList label={label}>
            <CommandEmpty>{`No matching ${noun}.`}</CommandEmpty>
            {all && (
              <>
                <CommandGroup>
                  <CommandDetailItem
                    value={'\u0000all'}
                    keywords={[all.label]}
                    title={all.label}
                    selected={all.checked}
                    selectionMode={several ? 'checkbox' : 'check'}
                    aria-checked={all.checked}
                    onSelect={() => {
                      if (!all.checked) all.onAll()
                      close()
                    }}
                  />
                </CommandGroup>
                <CommandSeparator />
              </>
            )}
            {[...groups].map(([group, list]) => (
              <CommandGroup key={group ?? '\u0000'} heading={group ?? heading}>
                {list.map((option) => (
                  <CommandDetailItem
                    key={option.id}
                    value={`option\u0000${option.id}`}
                    keywords={group ? [option.name, group] : [option.name]}
                    title={option.name}
                    disabled={option.disabled}
                    selected={option.checked}
                    selectionMode={several ? 'checkbox' : 'check'}
                    aria-checked={option.checked}
                    onSelect={() => {
                      onPick(option.id)
                      close()
                    }}
                  />
                ))}
              </CommandGroup>
            ))}
          </CommandList>
          {!!actions?.length && (
            // Under the list, not in it: always in view at the bottom, whatever the scroll.
            <CommandGroup forceMount className={COMMAND_FOOTER_CLASS}>
              {actions.map((action) => (
                <CommandItem
                  key={action.label}
                  value={`\u0000action\u0000${action.label}`}
                  forceMount
                  disabled={action.disabled}
                  onSelect={() => {
                    action.onSelect()
                    setOpen(false)
                  }}
                >
                  {action.label}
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
 * The trigger of a one-choice `SearchMenu` standing for a select: the chosen name and a chevron,
 * a fixed width so a longer name does not shift the bar.
 */
export function SearchMenuSelectTrigger({
  label,
  value,
  className,
  ...props
}: {
  /** The accessible name ("Category set"). */
  label: string
  /** The chosen option's name. */
  value: string
} & Omit<ComponentProps<typeof Button>, 'value' | 'children'>) {
  return (
    <Button
      aria-label={label}
      title={value}
      className={cn('w-36 justify-between', className)}
      {...props}
    >
      <span className="min-w-0 truncate">{value}</span>
      <ChevronDown />
    </Button>
  )
}
