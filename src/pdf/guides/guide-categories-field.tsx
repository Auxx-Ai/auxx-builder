/**
 * The Guide tile's **Categories**: the category values an entry applies to
 * (`appliesWhen.categories`), edited from the PDF. One row per category set, by name as the guide
 * keeps it, with a searchable pick of its values (none: any value of the set) and Remove; Add
 * category set offers the open PDF's sets not yet listed. Create category at the foot of a value
 * list adds the searched name to the PDF's set (`onCreate`, one undo step) and ticks it; a set the
 * PDF lacks takes the name into the guide only.
 */
import { ChevronDown, Plus, X } from 'lucide-react'
import { useMemo, useState } from 'react'
import type { GuideCategoryMatch } from '../../guides'
import { Button } from '../../ui/components/button'
import {
  Command,
  CommandDetailItem,
  CommandEmpty,
  COMMAND_FOOTER_CLASS,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '../../ui/components/command'
import { IconButton } from '../../ui/components/icon-button'
import { Popover, PopoverContent, PopoverTrigger } from '../../ui/components/popover'
import { normalizeGuideKeyword } from '../../guides'
import { RecordPicker, recordMatches } from '../../ui/record-picker'

/** A category set of the open PDF, with its values' names and swatches. */
export interface GuideCategorySetSource {
  id: string
  name: string
  values: readonly { name: string; color: string }[]
}

/** The open PDF's category sets for the Guide tile; absent without a PDF. */
export interface GuideCategoriesSource {
  sets: readonly GuideCategorySetSource[]
  /** Adds `name` to set `setId` (blank: "Category N"); the name it took, or the refusal. */
  create(setId: string, name: string): { name: string } | { error: string }
}

const sameName = (a: string, b: string) => normalizeGuideKeyword(a) === normalizeGuideKeyword(b)

export function GuideCategoriesField({
  value,
  source,
  onChange,
}: {
  value: readonly GuideCategoryMatch[]
  source: GuideCategoriesSource | undefined
  onChange(next: GuideCategoryMatch[]): void
}) {
  const [error, setError] = useState<string | null>(null)
  const sets = source?.sets ?? []
  const unused = sets.filter((set) => !value.some((match) => sameName(match.set, set.name)))
  const setMatch = (at: number, values: string[]) =>
    onChange(
      value.map((match, i) =>
        i === at ? { set: match.set, ...(values.length && { values }) } : match,
      ),
    )
  return (
    <div className="flex flex-col gap-1.5" role="group" aria-label="Categories">
      <span className="text-xs text-muted-foreground">Categories</span>
      {value.map((match, at) => {
        const set = sets.find((entry) => sameName(entry.name, match.set))
        return (
          <div key={match.set} className="flex items-center gap-2" data-guide-category={match.set}>
            <span className="w-24 shrink-0 truncate text-xs" title={match.set}>
              {match.set}
            </span>
            <ValuesPicker
              label={match.set}
              chosen={match.values ?? []}
              set={set}
              onChange={(values) => setMatch(at, values)}
              onCreate={(name) => {
                const trimmed = name.trim()
                const made = set && source ? source.create(set.id, trimmed) : { name: trimmed }
                if ('error' in made) return setError(made.error)
                setError(null)
                if (!made.name) return
                const values = match.values ?? []
                if (!values.some((entry) => sameName(entry, made.name)))
                  setMatch(at, [...values, made.name])
              }}
            />
            <IconButton
              size="icon-xs"
              label={`Remove ${match.set}`}
              onClick={() => onChange(value.filter((_, i) => i !== at))}
            >
              <X />
            </IconButton>
          </div>
        )
      })}
      {unused.length > 0 && (
        <RecordPicker
          aria-label="Add category set"
          placeholder="Add category set…"
          searchPlaceholder="Search category sets…"
          groups={[
            {
              id: 'sets',
              options: unused.map((set) => ({
                value: set.id,
                title: set.name,
                trailing: String(set.values.length),
              })),
            },
          ]}
          value=""
          onValueChange={(id) => {
            const set = unused.find((entry) => entry.id === id)
            if (set) onChange([...value, { set: set.name }])
          }}
        />
      )}
      {!value.length && !unused.length && (
        <span className="text-xs text-muted-foreground">
          {source ? 'This PDF has no category sets.' : 'Open a PDF to add categories.'}
        </span>
      )}
      {error && (
        <span role="alert" className="text-xs text-destructive">
          {error}
        </span>
      )}
    </div>
  )
}

/** A set's values as checkboxes, searchable, with Create category at the foot. */
function ValuesPicker({
  label,
  chosen,
  set,
  onChange,
  onCreate,
}: {
  label: string
  chosen: readonly string[]
  set: GuideCategorySetSource | undefined
  onChange(values: string[]): void
  onCreate(name: string): void
}) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  // The PDF's values, then the guide's own the PDF lacks (kept, so they can be unticked).
  const options = useMemo(() => {
    const known = set?.values ?? []
    const extra = chosen
      .filter((name) => !known.some((value) => sameName(value.name, name)))
      .map((name) => ({ name, color: '' }))
    return [...known, ...extra]
  }, [set, chosen])
  const shown = options.filter((option) => recordMatches(query, [option.name]))
  const isChosen = (name: string) => chosen.some((entry) => sameName(entry, name))
  const toggle = (name: string) =>
    onChange(isChosen(name) ? chosen.filter((entry) => !sameName(entry, name)) : [...chosen, name])
  const typed = query.trim()
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next)
        if (!next) setQuery('')
      }}
    >
      <PopoverTrigger asChild>
        <Button
          type="button"
          role="combobox"
          aria-expanded={open}
          aria-label={`${label} values`}
          variant="transparent"
          size="sm"
          className="builder-field-input min-w-0 flex-1 justify-start gap-2 px-2 text-xs font-normal"
        >
          <span
            className={
              chosen.length
                ? 'min-w-0 flex-1 truncate text-left'
                : 'min-w-0 flex-1 truncate text-left text-muted-foreground'
            }
          >
            {chosen.length ? chosen.join(', ') : 'Any value'}
          </span>
          <ChevronDown className="size-3.5 shrink-0 opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-(--radix-popover-trigger-width) min-w-64 p-0">
        <Command shouldFilter={false}>
          <CommandInput
            aria-label={`Search ${label.toLowerCase()}`}
            placeholder="Search…"
            value={query}
            onValueChange={setQuery}
          />
          <CommandList label={`${label} values`}>
            <CommandEmpty>Nothing found</CommandEmpty>
            <CommandGroup>
              {shown.map((option) => (
                <CommandDetailItem
                  key={option.name}
                  value={`value\u0000${option.name}`}
                  title={option.name}
                  icon={
                    option.color ? (
                      <span
                        aria-hidden="true"
                        className="inline-block size-3 shrink-0 rounded-sm border"
                        style={{ background: option.color }}
                      />
                    ) : undefined
                  }
                  selected={isChosen(option.name)}
                  selectionMode="checkbox"
                  onSelect={() => toggle(option.name)}
                />
              ))}
            </CommandGroup>
          </CommandList>
          <CommandGroup forceMount className={COMMAND_FOOTER_CLASS}>
            <CommandItem
              forceMount
              value={'\u0000footer'}
              disabled={!set && !typed}
              onSelect={() => {
                setQuery('')
                onCreate(typed)
              }}
            >
              <Plus aria-hidden="true" />
              {typed ? `Create category "${typed}"` : 'Create category'}
            </CommandItem>
          </CommandGroup>
        </Command>
      </PopoverContent>
    </Popover>
  )
}
