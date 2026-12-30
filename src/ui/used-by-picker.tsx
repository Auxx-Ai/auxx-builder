/**
 * Used by's one control (was takeoff-categories.md TK28), in the PDF's Fields dialog (a field's
 * list, and each choice's own) and the cost book's template: a search over the tree of tabs and
 * families, a checkbox per row. An empty list means every family (for a choice: every family the
 * field reaches), so Every family clears it and ticking off the last row does the same.
 *
 * A row can stand for several ids: a template tab and the one family of its name inside it read as
 * one row, since a set can name either. The row is ticked when the set names any of them, ticking
 * it names them all, and unticking drops them all. A saved list naming only one keeps its ids as
 * saved until the person changes that row.
 */
import { ChevronDown } from 'lucide-react'
import { useMemo, useState } from 'react'
import { Button } from './components/button'
import { Checkbox } from './components/checkbox'
import {
  Command,
  CommandDetailItem,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandList,
} from './components/command'
import { Popover, PopoverContent, PopoverTrigger } from './components/popover'
import { cn } from './lib/utils'
import { RECORD_PICKER_LOOK_CLASS, recordMatches } from './record-picker'

export const EVERY_FAMILY = 'Every family'
export const NO_FAMILY = 'No family'

/** A row of the tree. */
export interface UsedByOption {
  id: string
  name: string
  /** With its tabs and families above: "Walls > CIP walls". */
  path: string
  /** Every id the row stands for, `id` first; absent: `id` alone. */
  ids?: readonly string[]
}

/** The ids `option` stands for. */
export const usedByOptionIds = (option: UsedByOption): readonly string[] =>
  option.ids?.length ? option.ids : [option.id]

/** Whether `usedBy` names `option`: any of its ids. */
export const usedByNames = (usedBy: readonly string[] | undefined, option: UsedByOption) =>
  !!usedBy?.length && usedByOptionIds(option).some((id) => usedBy.includes(id))

/**
 * What the control reads: Every family, the names ticked, or No family when the only family listed
 * was deleted: the set still reaches none (`keepUsedByFolders`).
 */
export function usedBySummary(
  usedBy: readonly string[] | undefined,
  options: readonly UsedByOption[],
): string {
  if (!usedBy?.length) return EVERY_FAMILY
  const named: UsedByOption[] = []
  for (const id of usedBy) {
    const option = options.find((entry) => usedByOptionIds(entry).includes(id))
    if (option && !named.includes(option)) named.push(option)
  }
  return named.map((option) => option.name).join(', ') || NO_FAMILY
}

/**
 * `usedBy` with row `id` ticked or not, in the tree's order; an id the tree lacks is left as it is.
 * A row of several ids goes on or off whole.
 */
export function usedByToggled(
  usedBy: readonly string[] | undefined,
  id: string,
  options: readonly UsedByOption[],
): string[] {
  const row = options.find((option) => option.id === id)
  const ids = row ? usedByOptionIds(row) : [id]
  const on = new Set(usedBy ?? [])
  if (ids.some((entry) => on.has(entry))) for (const entry of ids) on.delete(entry)
  else for (const entry of ids) on.add(entry)
  const tree = options.flatMap(usedByOptionIds)
  const known = tree.filter((entry) => on.has(entry))
  const unknown = [...on].filter((entry) => !tree.includes(entry))
  return [...known, ...unknown]
}

export function UsedByPicker({
  usedBy,
  options,
  disabled,
  title,
  look = 'button',
  testId = 'category-used-by',
  onChange,
}: {
  /** Absent: every family. */
  usedBy: readonly string[] | undefined
  options: readonly UsedByOption[]
  disabled?: boolean
  title?: string
  /**
   * The trigger: a toolbar `button` reading "Used by: …", or as a `RecordPicker`'s a `field` in a
   * `FieldPanelRow` or a table `cell`, where the row or column already says Used by.
   */
  look?: 'button' | 'field' | 'cell'
  testId?: string
  /** null: every family. */
  onChange(next: readonly string[] | null): void
}) {
  const [query, setQuery] = useState('')
  const summary = usedBySummary(usedBy, options)
  const shown = useMemo(
    () => options.filter((option) => recordMatches(query, [option.path])),
    [options, query],
  )
  return (
    <Popover onOpenChange={(open) => !open && setQuery('')}>
      <PopoverTrigger asChild>
        {look === 'button' ? (
          <Button
            aria-label={`Used by: ${summary}`}
            title={title ?? 'The families and tabs this field is used by'}
            disabled={disabled}
            data-testid={testId}
          >
            <span className="max-w-40 truncate">Used by: {summary}</span>
            <ChevronDown aria-hidden="true" />
          </Button>
        ) : (
          <Button
            variant="transparent"
            size="sm"
            aria-label={`Used by: ${summary}`}
            title={title ?? summary}
            disabled={disabled}
            data-testid={testId}
            className={cn(
              'justify-start gap-2 text-xs font-normal',
              RECORD_PICKER_LOOK_CLASS[look],
            )}
          >
            <span className="min-w-0 flex-1 truncate text-left">{summary}</span>
            <ChevronDown aria-hidden="true" className="size-3.5 shrink-0 opacity-50" />
          </Button>
        )}
      </PopoverTrigger>
      <PopoverContent align={look === 'button' ? 'end' : 'start'} className="w-72 p-0">
        <Command shouldFilter={false}>
          <CommandInput
            aria-label="Search families"
            placeholder="Find a family…"
            value={query}
            onValueChange={setQuery}
          />
          <CommandList label="Used by">
            <CommandEmpty>No family matches</CommandEmpty>
            <CommandGroup>
              {!query.trim() && (
                <CommandDetailItem
                  value={`\u0000${EVERY_FAMILY}`}
                  title={EVERY_FAMILY}
                  trailing={<Checkbox checked={!usedBy?.length} className="pointer-events-none" />}
                  onSelect={() => onChange(null)}
                />
              )}
              {shown.map((option) => (
                <CommandDetailItem
                  key={option.id}
                  value={option.id}
                  data-used-by-option={option.id}
                  title={option.path}
                  trailing={
                    <Checkbox
                      checked={usedByNames(usedBy, option)}
                      className="pointer-events-none"
                    />
                  }
                  onSelect={() => {
                    const next = usedByToggled(usedBy, option.id, options)
                    onChange(next.length ? next : null)
                  }}
                />
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  )
}
