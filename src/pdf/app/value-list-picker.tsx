/**
 * The One list picker of the bars' Categories and Edge tags chips (mockup
 * `docs/plans/estimator/mockups/takeoff-bar-pickers.html`, A): one search and one flat list, a
 * heading per set and every value a click away with its swatch. A pick keeps the list open, so
 * several sets are one visit. `multi`: several values per set, a checkbox per row, a value on only
 * some of the items indeterminate; else one value per set, a check on it. A set with a value has
 * Clear in its heading. `required` is the one value of a zone: a pick closes the list and Create
 * needs a typed name; without `onClear` no set has Clear.
 *
 * Create (TK16a): one row at the foot of the list, never one per set. Nothing typed it reads
 * `Create category`: a blank "Category N", opened at once in the editor below to be named. A typed
 * name no value has: `Create category "X"`. With several sets it reads `Create category in…` (or
 * `Create "X" in…`) and shows the sets in the list's place to choose from (Escape or Back
 * returns). A set's heading also has a hover-revealed + (New value in <set>), as the blank Create
 * in that set. A set without values yet is its heading alone while nothing is typed.
 *
 * No set (TK16c): the chip is still there and its list reads "No categories yet"; with
 * `onCreateInNewSet` the same `Create category` row makes the first set with the category in it
 * (one step), a blank one opened in the editor.
 *
 * Edit categories… (TK16d): with `onManage`, the last row at the foot, always there (no set yet
 * too): the list closes and the Categories dialog opens on the first set, to make sets and values.
 *
 * Edit (TK16b): with `onEdit`, a value's row slides in a pencil on hover (`RowSlideActions`); it
 * puts the value's name and swatch in place of the search, Enter or ✓ saves, Escape or ✕ cancels.
 *
 * The Fields chip: a heading per choice field (`noun` "value", the foot's "Edit fields…"); a field
 * with several values (F11) is checked per row in a list of one value per field
 * (`PdfValueListSet.multi`); each value in force shows its origin on its row ("by hand", "zone
 * Podium"), and the heading's tooltip says where the value comes from and what lies below.
 */
import { Check, ChevronDown, Pencil, Plus, Settings2, X } from 'lucide-react'
import { type ReactNode, useMemo, useState } from 'react'
import { ColorPopover } from '../../ui/color-popover/color-popover'
import { Button } from '../../ui/components/button'
import { Checkbox } from '../../ui/components/checkbox'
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
import { Popover, PopoverContent, PopoverTrigger } from '../../ui/components/popover'
import { RowSlideActions } from '../../ui/components/row-slide-actions'
import { ErrorMessage } from '../../ui/error-message'
import { cn } from '../../ui/lib/utils'
import { filterRecordGroups, RECORD_PICKER_LOOK_CLASS } from '../../ui/record-picker'
import { categoryKey } from '../model/zone'

export interface PdfValueListSet {
  id: string
  name: string
  options: readonly {
    value: string
    label: string
    color: string
    /** Why it cannot be picked here, shown on its row. */
    unavailable?: string
  }[]
  /**
   * The values in force (`on: 'some'`: on only some of the items, Mixed); `color` for one that is
   * no option yet; `from`: where it comes from, shown on its row.
   */
  chosen: readonly { name: string; on?: 'all' | 'some'; color?: string; from?: string }[]
  /** Its values are fixed (a yes/no field): no Create, no Edit. */
  fixed?: boolean
  /** Several values (F11): a checkbox per row, whatever the picker's `multi`. */
  multi?: boolean
  /** The heading's tooltip: where the value comes from and what lies below it. */
  title?: string
  /**
   * Its value may be cleared (its heading's Clear, a click on the chosen value); false for a zone's
   * last category (step 2). Absent: it may.
   */
  clearable?: boolean
  /**
   * Before the heading's name: the field's source mark, opening its chain. A button of its own, not
   * one of the list's rows.
   */
  mark?: ReactNode
  /** F23: a read-only field, greyed with this reason where its values would be. */
  readOnlyReason?: string
}

/** What Create made: the new value's name, or the refusal. */
export type PdfValueListCreated = { name: string } | { error: string }

/** An Edit saved: what changed of the value. */
export interface PdfValueListEdit {
  name?: string
  color?: string
}

const LIST_LIMIT = 200
const NO_COLOR = '#888888'

/** The sets Create offers: every set, or for a typed name those without a value of that name. */
export function valueListCreateSets(
  sets: readonly PdfValueListSet[],
  query: string,
): readonly PdfValueListSet[] {
  const open = sets.filter((set) => !set.fixed)
  const name = query.trim()
  if (!name) return open
  const key = categoryKey(name)
  return open.filter((set) => !set.options.some((option) => categoryKey(option.value) === key))
}

/**
 * The Create row's words: the typed name (blank: a new `noun`), its one set named when the list
 * has several, the set chosen next when several take it. No set: the `noun` of a new set.
 */
export function valueListCreateLabel(
  name: string,
  creatable: readonly PdfValueListSet[],
  several: boolean,
  noun = 'category',
): string {
  const what = name ? `"${name}"` : noun
  if (creatable.length > 1) return `Create ${what} in…`
  const [set] = creatable
  if (several && set) return `Create ${what} in ${set.name}`
  return name ? `Create ${noun} "${name}"` : `Create ${noun}`
}

const Swatch = ({ color }: { color: string }) => (
  <span
    aria-hidden="true"
    className="inline-block size-2.5 shrink-0 rounded-sm border"
    style={{ background: color }}
  />
)

/** The value being edited: its set, its name, the draft name and a picked color (unset: as is). */
interface EditDraft {
  setId: string
  from: string
  name: string
  color?: string
}

export function PdfValueListPicker({
  label,
  summary,
  icon,
  title,
  multi,
  required,
  sets,
  disabled,
  onPick,
  onClear,
  onCreate,
  onCreateInNewSet,
  onManage,
  onEdit,
  noun = 'category',
  manageLabel = 'Edit categories…',
  emptyLabel = 'No categories yet',
  mark,
  look = 'chip',
}: {
  label: string
  /** What the chip reads; `label` while no value is set. */
  summary: string
  /** The chip's icon while no value is set. */
  icon: ReactNode
  title?: string
  /** What a value is called in Create ("category", "value"). */
  noun?: string
  /** The foot's row of `onManage` ("Edit categories…", "Edit fields…"). */
  manageLabel?: string
  /** What the list reads with no set ("No categories yet", "No fields yet"). */
  emptyLabel?: string
  /** Before the chip's swatches: the override dot of a value held at this level (F19). */
  mark?: ReactNode
  /** The trigger: a bar's chip, or a field in a `FieldPanelRow` as `RecordPicker`'s (no `icon`). */
  look?: 'chip' | 'field'
  multi?: boolean
  /** The items always hold one value: a pick closes the list, Create needs a typed name. */
  required?: boolean
  sets: readonly PdfValueListSet[]
  disabled?: boolean
  /** A row clicked: `on` is whether the value is on every item now. */
  onPick(setId: string, name: string, on: boolean): void
  /** Absent: no Clear. */
  onClear?(set: PdfValueListSet): void
  /** A new value of the set by `name` (blank: "Category N"); absent: not offered. */
  onCreate?(setId: string, name: string): PdfValueListCreated
  /**
   * A new category set with the value `name` in it (blank: "Category N"), one step; offered while
   * no set takes values. The set and the value, or the refusal.
   */
  onCreateInNewSet?(name: string): ({ setId: string } & { name: string }) | { error: string }
  /** Edit categories…: the Categories dialog on the set (null: no set yet). Absent: no row. */
  onManage?(setId: string | null): void
  /** A value renamed or recolored; the refusal, or null. Absent: no Edit. */
  onEdit?(setId: string, name: string, edit: PdfValueListEdit): string | null
}) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [error, setError] = useState<string | null>(null)
  // Create's set chooser (several sets take the typed name) and the editor in the search's place.
  const [choosing, setChoosing] = useState(false)
  const [editing, setEditing] = useState<EditDraft | null>(null)
  const shown = useMemo(
    () =>
      filterRecordGroups(
        sets.map((set) => ({
          id: set.id,
          heading: set.name,
          options: set.options.map((option) => ({ value: option.value, title: option.label })),
        })),
        query,
        LIST_LIMIT,
      ),
    [sets, query],
  )
  const colorOf = (setId: string, name: string) =>
    sets.find((set) => set.id === setId)?.options.find((option) => option.value === name)?.color
  const swatches = sets
    .flatMap((set) =>
      set.chosen.map((value) => colorOf(set.id, value.name) ?? value.color ?? NO_COLOR),
    )
    .slice(0, 3)
  const change = (next: boolean) => {
    setOpen(next)
    if (next) return
    setQuery('')
    setError(null)
    setChoosing(false)
    setEditing(null)
  }
  /** Creates `name` (blank: "Category N") in the set; the new value's name, or null if refused. */
  const create = (setId: string, name: string): string | null => {
    if (!onCreate) return null
    const result = onCreate(setId, name)
    if ('error' in result) {
      setError(result.error)
      return null
    }
    setError(null)
    setQuery('')
    setChoosing(false)
    if (required) change(false)
    return result.name
  }
  const edit = (setId: string, name: string) => {
    setError(null)
    setChoosing(false)
    setEditing({ setId, from: name, name })
  }
  const save = () => {
    if (!editing || !onEdit) return
    const name = editing.name.trim()
    if (!name) {
      setError('Type a name.')
      return
    }
    const color = colorOf(editing.setId, editing.from)
    const changes: PdfValueListEdit = {
      ...(name !== editing.from ? { name } : {}),
      ...(editing.color && editing.color !== color ? { color: editing.color } : {}),
    }
    const refusal = Object.keys(changes).length
      ? onEdit(editing.setId, editing.from, changes)
      : null
    setError(refusal)
    if (!refusal) setEditing(null)
  }
  /** Creates `name` in the set (a new set while `setId` is null); a blank one opens the editor. */
  const createIn = (setId: string | null, name: string) => {
    if (setId === null) {
      if (!onCreateInNewSet) return
      const made = onCreateInNewSet(name)
      if ('error' in made) return void setError(made.error)
      setError(null)
      setQuery('')
      if (required) change(false)
      else if (!name && onEdit) edit(made.setId, made.name)
      return
    }
    const made = create(setId, name)
    const set = sets.find((each) => each.id === setId)
    if (made && !name && set && editable(set)) edit(setId, made)
  }
  const cancel = () => {
    setError(null)
    setEditing(null)
  }
  const name = query.trim()
  const several = sets.length > 1
  // Blank Create is a "Category N" to name next; the zone's one value needs a typed name.
  const creatable = onCreate && (name || !required) ? valueListCreateSets(sets, name) : []
  // No set takes new values (none yet, or only a condition's fixed inputs): Create makes the first.
  const setless = !sets.some((set) => !set.fixed) && !!onCreateInNewSet && (!!name || !required)
  const editable = (set: PdfValueListSet) => !!onEdit && !set.fixed
  const multiple = (set: PdfValueListSet) => !!multi || !!set.multi
  // New value (blank, then named in the editor): not for the one value of a zone.
  const addable = (set: PdfValueListSet) => !!onCreate && !required && !set.fixed
  const empty = name
    ? []
    : sets.filter((set) => !set.options.length && (addable(set) || set.readOnlyReason))
  const swatch = editing ? (editing.color ?? colorOf(editing.setId, editing.from) ?? NO_COLOR) : ''
  return (
    <Popover open={open} onOpenChange={change}>
      <PopoverTrigger asChild>
        <Button
          variant={look === 'field' ? 'transparent' : 'outline'}
          size="sm"
          aria-label={`${label}: ${summary}`}
          title={title}
          disabled={disabled}
          className={
            look === 'field'
              ? cn('justify-start gap-2 text-xs font-normal', RECORD_PICKER_LOOK_CLASS.field)
              : 'h-7 w-full justify-start gap-1.5 px-2 text-xs'
          }
        >
          {mark}
          {swatches.length ? (
            <span className="flex shrink-0 -space-x-0.5">
              {swatches.map((color, index) => (
                <Swatch key={index} color={color} />
              ))}
            </span>
          ) : look === 'field' ? null : (
            icon
          )}
          <span
            className={cn(
              'min-w-0 flex-1 truncate text-left',
              !swatches.length && 'text-muted-foreground',
            )}
          >
            {summary}
          </span>
          <ChevronDown aria-hidden="true" className="size-3 shrink-0 opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        className="w-64 p-0"
        // Escape leaves the editor or the set chooser first, the list open.
        onEscapeKeyDown={(event) => {
          if (editing) cancel()
          else if (choosing) setChoosing(false)
          else return
          event.preventDefault()
        }}
      >
        <Command shouldFilter={false}>
          {editing ? (
            // The list's keys (arrows, Enter) stay out of the editor, the color popover's too: its
            // portal's events bubble here through React.
            <div
              className="flex shrink-0 items-center gap-1.5 border-b border-border/50 ps-3 pe-1 dark:border-[#323842]/80"
              data-value-list-editor=""
              onKeyDown={(event) => event.stopPropagation()}
            >
              <ColorPopover
                label={`Color of ${editing.from}`}
                value={swatch}
                triggerTitle
                triggerClassName="size-3.5 shrink-0 rounded-sm border p-0"
                onPick={(color) => color && setEditing({ ...editing, color })}
              >
                <span className="block size-full rounded-sm" style={{ background: swatch }} />
              </ColorPopover>
              <input
                autoFocus
                onFocus={(event) => event.currentTarget.select()}
                aria-label={`Name of ${editing.from}`}
                className="flex h-8 min-w-0 flex-1 bg-transparent py-1 text-sm outline-hidden"
                value={editing.name}
                onChange={(event) => setEditing({ ...editing, name: event.target.value })}
                onKeyDown={(event) => {
                  if (event.key !== 'Enter') return
                  event.preventDefault()
                  save()
                }}
              />
              <Button type="button" size="icon-xs" variant="ghost" aria-label="Save" onClick={save}>
                <Check />
              </Button>
              <Button
                type="button"
                size="icon-xs"
                variant="ghost"
                aria-label="Cancel"
                onClick={cancel}
              >
                <X />
              </Button>
            </div>
          ) : (
            <CommandInput
              autoFocus
              aria-label={`Search ${label.toLowerCase()}`}
              placeholder="Find a value…"
              value={query}
              onValueChange={(next) => {
                setQuery(next)
                setChoosing(false)
              }}
            />
          )}
          <CommandList label={label}>
            {choosing ? (
              <CommandGroup heading={name ? `Create "${name}" in` : `Create ${noun} in`}>
                {creatable.map((set) => (
                  <CommandItem
                    key={set.id}
                    value={`\u0000create${set.id}`}
                    onSelect={() => createIn(set.id, name)}
                  >
                    <Plus aria-hidden="true" />
                    {set.name}
                  </CommandItem>
                ))}
              </CommandGroup>
            ) : (
              <>
                {sets.length ? (
                  <CommandEmpty>No value matches</CommandEmpty>
                ) : (
                  <p className="m-0 px-3 py-4 text-center text-xs text-muted-foreground">
                    {emptyLabel}
                  </p>
                )}
                {[
                  ...shown.groups.map((group) => ({
                    set: sets.find((candidate) => candidate.id === group.id),
                    group,
                  })),
                  ...empty.map((set) => ({ set, group: null })),
                ].map(({ set, group }) => {
                  if (!set) return null
                  return (
                    <CommandGroup
                      key={set.id}
                      className="group/value-set"
                      heading={
                        <span className="group/field-row flex items-center gap-2">
                          {set.mark}
                          <span className="min-w-0 flex-1 truncate" title={set.title}>
                            {set.name}
                            {set.multi && !multi ? ' · several' : ''}
                          </span>
                          {addable(set) && (
                            <button
                              type="button"
                              className="flex size-4 shrink-0 items-center justify-center rounded opacity-0 transition-opacity hover:bg-accent hover:text-foreground focus-visible:opacity-100 group-hover/value-set:opacity-100 motion-reduce:transition-none [&_svg]:size-3"
                              aria-label={`New value in ${set.name}`}
                              title={`New value in ${set.name}`}
                              onClick={() => {
                                const made = create(set.id, '')
                                if (made && editable(set)) edit(set.id, made)
                              }}
                            >
                              <Plus aria-hidden="true" />
                            </button>
                          )}
                          {onClear && set.chosen.length > 0 && set.clearable !== false && (
                            <button
                              type="button"
                              className="shrink-0 hover:text-foreground hover:underline"
                              aria-label={`Clear ${set.name}`}
                              onClick={() => onClear(set)}
                            >
                              Clear
                            </button>
                          )}
                        </span>
                      }
                    >
                      {!group && (
                        <p className="m-0 px-2 py-1 text-xs text-muted-foreground">
                          {set.readOnlyReason ?? 'No values yet'}
                        </p>
                      )}
                      {group?.options.map((option) => {
                        const value = set.chosen.find((chosen) => chosen.name === option.value)
                        const on = !!value && value.on !== 'some'
                        const some = value?.on === 'some'
                        const row = set.options.find((each) => each.value === option.value)
                        return (
                          <CommandDetailItem
                            key={option.value}
                            value={`${set.id}\u0000${option.value}`}
                            data-option-value={option.value}
                            icon={<Swatch color={row?.color ?? NO_COLOR} />}
                            title={option.title}
                            secondary={row?.unavailable}
                            disabled={!!row?.unavailable}
                            trailing={
                              <>
                                {value?.from && (
                                  <span
                                    className="text-[10.5px] text-muted-foreground"
                                    data-value-origin=""
                                  >
                                    {value.from}
                                  </span>
                                )}
                                {multiple(set) ? (
                                  <Checkbox
                                    checked={some ? 'indeterminate' : on}
                                    className="pointer-events-none"
                                  />
                                ) : on ? (
                                  <Check aria-hidden="true" className="size-3.5 text-info" />
                                ) : null}
                              </>
                            }
                            slideActions={
                              editable(set) && (
                                <RowSlideActions group="cmd-item">
                                  <Button
                                    type="button"
                                    size="icon-xs"
                                    variant="ghost"
                                    aria-label={`Edit ${option.title}`}
                                    title="Rename or recolor"
                                    onClick={(event) => {
                                      // Not the row's pick.
                                      event.preventDefault()
                                      event.stopPropagation()
                                      edit(set.id, option.value)
                                    }}
                                  >
                                    <Pencil />
                                  </Button>
                                </RowSlideActions>
                              )
                            }
                            // A value on some of the items goes to all, as a Mixed chip's click did.
                            onSelect={() => {
                              // A value that may not be cleared stays as it is.
                              // Several values: a click always adds or takes off (F11).
                              if (!on || set.clearable !== false || multiple(set))
                                onPick(set.id, option.value, !on)
                              if (required) change(false)
                            }}
                          />
                        )
                      })}
                    </CommandGroup>
                  )
                })}
                {shown.hidden > 0 && (
                  <p className="m-0 px-3 py-1.5 text-xs text-muted-foreground" role="status">
                    {shown.hidden} more; type to narrow the list.
                  </p>
                )}
              </>
            )}
          </CommandList>
          {(creatable.length > 0 || setless || onManage) && !editing && (
            <CommandGroup forceMount className={COMMAND_FOOTER_CLASS}>
              {choosing ? (
                <CommandItem forceMount value={'\u0000back'} onSelect={() => setChoosing(false)}>
                  <X aria-hidden="true" />
                  Back to the values
                </CommandItem>
              ) : (
                (creatable.length > 0 || setless) && (
                  <CommandItem
                    forceMount
                    value={'\u0000create'}
                    onSelect={() => {
                      const [only] = creatable
                      if (creatable.length > 1) setChoosing(true)
                      else createIn(only?.id ?? null, name)
                    }}
                  >
                    <Plus aria-hidden="true" />
                    {valueListCreateLabel(name, creatable, several, noun)}
                  </CommandItem>
                )
              )}
              {onManage && !choosing && (
                <CommandItem
                  forceMount
                  value={'\u0000manage'}
                  onSelect={() => {
                    const first = sets.find((set) => !set.fixed)
                    change(false)
                    onManage(first?.id ?? null)
                  }}
                >
                  <Settings2 aria-hidden="true" />
                  {manageLabel}
                </CommandItem>
              )}
            </CommandGroup>
          )}
          <ErrorMessage error={error} className="px-3 pb-2 text-xs" />
        </Command>
      </PopoverContent>
    </Popover>
  )
}
