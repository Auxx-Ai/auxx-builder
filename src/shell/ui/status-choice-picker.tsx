/** The searchable picker of a tool bar's `select` choice (`StatusChoicePicker`). */
import { Check, ChevronDown } from 'lucide-react'
import { useMemo, useRef, useState } from 'react'
import { Badge } from '../../ui/components/badge'
import { Button } from '../../ui/components/button'
import {
  Command,
  CommandDetailItem,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandList,
} from '../../ui/components/command'
import { Popover, PopoverContent, PopoverTrigger } from '../../ui/components/popover'
import { cn } from '../../ui/lib/utils'
import { MIXED_PLACEHOLDER } from '../../ui/measurement-field'
import type { StatusChoiceOption } from './tool-status-bar'

const PICKER_CHOSEN = (
  <span className="flex size-4 shrink-0 items-center justify-center rounded-full border border-blue-800 bg-info">
    <Check className="size-2.5! text-white" strokeWidth={4} />
  </span>
)

/**
 * A `select` choice whose options have groups, details, badges or reasons (MEP pickers 6A): a
 * trigger with the value's label, and a popover with a search box, the options under their group
 * headings, the detail muted at the row's end, the badge, and rows that cannot be chosen drawn
 * disabled with their reason. The canvas keeps its keys after a choice (the focus is not put back
 * on the trigger), as the bar's gallery.
 */
export function StatusChoicePicker({
  label,
  options,
  value,
  disabled,
  onChoose,
}: {
  label: string
  options: readonly StatusChoiceOption[]
  /** null: mixed. */
  value: string | null
  disabled?: boolean
  onChoose: (value: string) => void
}) {
  const [open, setOpen] = useState(false)
  const chosen = useRef(false)
  const current = value === null ? undefined : options.find((option) => option.value === value)
  const groups = useMemo(() => {
    const out = new Map<string, StatusChoiceOption[]>()
    for (const option of options) {
      const list = out.get(option.heading ?? '')
      if (list) list.push(option)
      else out.set(option.heading ?? '', [option])
    }
    return [...out]
  }, [options])
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          role="combobox"
          aria-expanded={open}
          aria-label={label}
          variant="transparent"
          size="sm"
          disabled={disabled}
          data-status-choice-picker=""
          className="builder-field-input w-full min-w-0 justify-start gap-2 px-2"
          {...(current ? { title: current.tooltip } : {})}
        >
          <span
            className={cn(
              'min-w-0 flex-1 truncate text-left text-xs',
              !current && 'text-muted-foreground italic',
            )}
          >
            {current?.label ?? MIXED_PLACEHOLDER}
          </span>
          <ChevronDown className="size-3.5 shrink-0 opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        className="w-(--radix-popover-trigger-width) min-w-72 p-0"
        onCloseAutoFocus={(event) => {
          if (chosen.current) event.preventDefault()
          chosen.current = false
        }}
      >
        <Command defaultValue={value ?? undefined}>
          <CommandInput aria-label={`Search ${label.toLowerCase()}`} placeholder="Search…" />
          <CommandList className="max-h-[30rem]">
            <CommandEmpty>Nothing found</CommandEmpty>
            {groups.map(([group, list]) => (
              <CommandGroup key={group || '__none'} heading={group || undefined}>
                {list.map((option) => (
                  <CommandDetailItem
                    key={option.value}
                    value={option.value}
                    keywords={[option.label, option.detail ?? '', group]}
                    disabled={!!option.disabledReason}
                    data-option-value={option.value}
                    title={option.label}
                    {...(option.disabledReason
                      ? {
                          secondary: (
                            <span className="text-(--severity-warning-fg)">
                              {option.disabledReason}
                            </span>
                          ),
                        }
                      : {})}
                    trailing={
                      option.badge || option.detail || option.value === value ? (
                        <>
                          {option.badge && (
                            <Badge
                              tone={
                                option.badge === 'Preferred' || option.badge === 'Auto'
                                  ? 'info'
                                  : 'neutral'
                              }
                            >
                              {option.badge}
                            </Badge>
                          )}
                          {option.detail && (
                            <span className="max-w-40 truncate text-xs text-muted-foreground">
                              {option.detail}
                            </span>
                          )}
                          {option.value === value && PICKER_CHOSEN}
                        </>
                      ) : undefined
                    }
                    onSelect={() => {
                      chosen.current = true
                      setOpen(false)
                      if (option.value !== value) onChoose(option.value)
                    }}
                  />
                ))}
              </CommandGroup>
            ))}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  )
}
