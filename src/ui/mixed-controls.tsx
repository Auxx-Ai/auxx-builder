/**
 * Mixed-capable controls of the inspectors and action bars (multi-selection inspector, "Mixed-capable
 * controls"): the angle row, number row, option select and checkbox row (the level select reads the
 * design: `level-select.tsx`). Each shows one value or Mixed (empty input with the placeholder "Mixed", a disabled "Mixed" select entry, an
 * indeterminate checkbox), commits through `onCommit` only on a real edit, and has the action bar's
 * compact size (`compact`: an `ActionBarField` with the label as prefix, no panel row). The length
 * control is `LengthInput`, the type control `TypeSelect`, the material control `MaterialPicker`.
 */
import { ChevronDown, RotateCw } from 'lucide-react'
import {
  useId,
  useState,
  useSyncExternalStore,
  type ComponentProps,
  type CSSProperties,
  type ReactNode,
} from 'react'
import { roundDecimals } from '../units/numbers'
import { ActionBarField, type ActionBarFieldWidth } from '../shell/ui/action-bar-field'
import { Button } from './components/button'
import { Checkbox } from './components/checkbox'
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from './components/command'
import { Popover, PopoverContent, PopoverTrigger } from './components/popover'
import { FieldIconButton } from './field-icon-button'
import { Switch } from './components/switch'
import { FieldInputAdapter } from './field-input-adapter'
import { FieldPanelRow } from './field-panel'
import { leaveFieldOnEscape } from './lib/leave-field'
import {
  angleCommit,
  angleText,
  MIXED_LABEL,
  numberCommit,
  optionKey,
  selectCommit,
  selectEntries,
} from './inspector-fields/control-model'
import type { FieldGallery, FieldOption, FieldPopoverToggle } from './inspector-fields/types'
import {
  GalleryDetails,
  GalleryPicker,
  type GalleryOption,
  type GalleryRow,
} from './gallery-picker'
import { galleryPicture } from './gallery-pictures'
import { RecordPicker } from './record-picker'
import { PickerBadge, PickerCompactRow, PickerContext, pickerGroups } from './picker-parts'
import { cn } from './lib/utils'
import './mixed-controls.css'

type Override = ComponentProps<typeof FieldPanelRow>['override']

export interface ControlProps<V> {
  label: string
  /** Accessible name of the input when it differs from the visible `label`. */
  ariaLabel?: string
  /** Ignored while `mixed`. */
  value: V | undefined
  mixed?: boolean
  disabled?: boolean
  /** The action bar's compact size. */
  compact?: boolean
  description?: string
  override?: Override
  /** A real edit; returns an error to show, or nothing once applied. */
  onCommit: (value: V) => string | null | undefined
}

/** A row's icon buttons after its value, one per cell (`FieldIconButton`s; panel size only). */
export type FieldTrailing = ReactNode | readonly ReactNode[]

/** The panel row, or in the compact size one `ActionBarField` with an inline error. */
export function ControlFrame({
  label,
  compact,
  width,
  description,
  error,
  override,
  trailing,
  fullWidth,
  barWidthPx,
  children,
}: {
  label: string
  compact?: boolean
  width: ActionBarFieldWidth
  /** Bar size: the input's width in px in place of `width`'s (a wide gallery, WLG6). */
  barWidthPx?: number
  description?: string
  error?: string | null
  override?: Override
  /**
   * Icon buttons after the value (panel size only), each in a cell of its own: `FieldIconButton`s,
   * passed to `FieldPanelRow`'s `trailing`.
   */
  trailing?: FieldTrailing
  /**
   * Panel size: no label column, the control spans the row (`FieldPanelRow.hideLabel`). Bar size:
   * no label, the control names itself (the Type field, always the bar's first).
   */
  fullWidth?: boolean
  children: ReactNode
}) {
  const cells = ((Array.isArray(trailing) ? trailing : [trailing]) as readonly ReactNode[]).filter(
    (cell): cell is Exclude<ReactNode, null | undefined | boolean> =>
      cell !== null && cell !== undefined && typeof cell !== 'boolean',
  )
  if (compact)
    return (
      <ActionBarField
        label={fullWidth ? undefined : label}
        width={width}
        title={error ?? description}
        {...(barWidthPx
          ? { style: { '--action-bar-field-width': `${barWidthPx}px` } as CSSProperties }
          : {})}
      >
        {children}
        {error && (
          <span role="alert" className="action-bar-field-error">
            {error}
          </span>
        )}
      </ActionBarField>
    )
  return (
    <FieldPanelRow
      title={label}
      description={description}
      error={error}
      override={override}
      hideLabel={fullWidth}
      {...(cells.length ? { trailing: cells } : {})}
    >
      {children}
    </FieldPanelRow>
  )
}

/** An angle in radians, typed in degrees; Enter or blur commits, Escape restores. */
export function AngleInput({
  label,
  ariaLabel,
  value,
  mixed = false,
  disabled,
  compact,
  description,
  override,
  validate,
  quarterTurn,
  onCommit,
}: ControlProps<number> & {
  validate?: (rad: number) => string | null
  /** Accessible name of a ghost button at the row's end that turns the value by 90°. */
  quarterTurn?: string
}) {
  const shown = mixed ? '' : angleText(value)
  const [draft, setDraft] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const commit = () => {
    if (draft === null) return
    const result = angleCommit(draft, shown, mixed)
    if (result.kind === 'none') {
      setDraft(null)
      setError(null)
      return
    }
    const message =
      result.kind === 'error'
        ? result.error
        : (validate?.(result.value) ?? onCommit(result.value) ?? null)
    setError(message || null)
    if (!message) setDraft(null)
  }
  const turn = () => {
    if (mixed || value === undefined) return
    const next = (value + Math.PI / 2) % (2 * Math.PI)
    setError(validate?.(next) ?? onCommit(next) ?? null)
  }
  return (
    <ControlFrame
      label={label}
      compact={compact}
      width="length"
      description={description}
      error={error}
      override={override}
      trailing={
        quarterTurn && !compact ? (
          <FieldIconButton
            label={quarterTurn}
            wrap
            disabledReason={mixed ? 'The items have different angles' : undefined}
            disabled={disabled || mixed || value === undefined}
            onClick={turn}
          >
            <RotateCw />
          </FieldIconButton>
        ) : undefined
      }
    >
      <FieldInputAdapter
        kind="angle"
        numericUnit="°"
        onNumericCommit={(text) => {
          const result = angleCommit(text, shown, mixed)
          if (result.kind === 'none') {
            setDraft(null)
            setError(null)
            return null
          }
          const message =
            result.kind === 'error'
              ? result.error
              : (validate?.(result.value) ?? onCommit(result.value) ?? null)
          setError(message || null)
          if (!message) setDraft(null)
          return message
        }}
        aria-label={ariaLabel ?? label}
        aria-invalid={!!error}
        disabled={disabled}
        value={draft ?? shown}
        {...(mixed ? { placeholder: MIXED_LABEL } : {})}
        onChange={(event) => {
          setDraft(event.target.value)
          setError(null)
        }}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault()
            event.stopPropagation()
            commit()
          } else if (event.key === 'Escape') {
            event.preventDefault()
            event.stopPropagation()
            leaveFieldOnEscape(event.currentTarget, () => {
              setDraft(null)
              setError(null)
            })
          }
        }}
      />
    </ControlFrame>
  )
}

/** A plain number with optional bounds and unit suffix. */
export function NumberField({
  label,
  ariaLabel,
  value,
  mixed = false,
  disabled,
  compact,
  description,
  override,
  min,
  max,
  step,
  suffix,
  integer,
  decimals,
  validate,
  onCommit,
}: ControlProps<number> & {
  min?: number
  max?: number
  step?: number
  suffix?: string
  integer?: boolean
  /**
   * Places the value shows (display only): an untouched field commits nothing, so the saved
   * value keeps its full precision. Absent: as saved.
   */
  decimals?: number
  validate?: (value: number) => string | null
}) {
  const [error, setError] = useState<string | null>(null)
  const shown =
    decimals === undefined || value === undefined ? value : roundDecimals(value, decimals)
  return (
    <ControlFrame
      label={label}
      compact={compact}
      // On a bar the steppers take 24 px: a count's width plus theirs, and a length's with a unit.
      width={suffix ? 'length' : 'number'}
      description={description}
      error={error}
      override={override}
    >
      <FieldInputAdapter
        kind="number"
        integer={integer}
        aria-label={ariaLabel ?? label}
        value={mixed ? undefined : shown}
        {...(mixed ? { placeholder: MIXED_LABEL } : {})}
        min={min}
        max={max}
        step={step}
        unit={suffix}
        disabled={disabled}
        onValueChange={(next) => {
          const result = numberCommit(next, mixed ? undefined : shown, mixed)
          if (result.kind !== 'commit') return
          const message = validate?.(result.value) ?? (onCommit(result.value) || null)
          setError(message)
          return message
        }}
      />
    </ControlFrame>
  )
}

/**
 * Lists with more choices than this get the searchable picker instead of a plain list; short fixed
 * lists keep the list.
 */
export const SEARCHABLE_OPTION_COUNT = 6

/**
 * The select control's `picker` (MEP pickers) as `OptionSelect` takes it: the search box's
 * placeholder, the context line above the list and the trigger's state chip, already resolved for
 * the field's design and records.
 */
export interface OptionPickerLook {
  search?: string | undefined
  context?: ReactNode
  chip?: string | undefined
  /** A wide trigger in the action bar (long names: a fitting's). */
  wide?: boolean | undefined
  /** A narrow trigger in the action bar (short values: a pipe size). */
  narrow?: boolean | undefined
}

/**
 * A select over `options` (any value type); a value missing from them is shown, not choosable.
 * `gallery`: picture tiles. `picker`: the shared picker (`PickerSelect`). Otherwise more than
 * `SEARCHABLE_OPTION_COUNT` choices, or `searchable`: the searchable picker.
 */
export function OptionSelect<V>(
  props: ControlProps<V> & {
    options: readonly FieldOption<V>[]
    format?: (value: V) => string
    /** A control at the row's end, after the select (panel size only). */
    trailing?: FieldTrailing
    /** Always the searchable picker (levels). */
    searchable?: boolean
    /** A right-aligned muted text per option in the picker (a level's elevation). */
    detail?: (option: FieldOption<V>) => string | undefined
    /** A gallery of the options' pictures instead of a list (GQ3; the select control's flag). */
    gallery?: FieldGallery
    /** Resolved visible switch row for `gallery`. */
    popoverToggle?: FieldPopoverToggle
    /** The shared picker, as `TypeSelect` draws it (the select control's `picker`). */
    picker?: OptionPickerLook
  },
) {
  if (props.gallery) return <GallerySelect {...props} gallery={props.gallery} />
  if (props.picker) return <PickerSelect {...props} picker={props.picker} />
  return props.searchable || props.options.length > SEARCHABLE_OPTION_COUNT ? (
    <SearchableSelect {...props} />
  ) : (
    <ListSelect {...props} />
  )
}

/** An option's description short enough for a tile's second line (GP10: "Wall tops"). */
export const GALLERY_SECONDARY_MAX = 24

/**
 * The tiles and rows of a gallery select (GQ3, GP6): each option a tile with its label as the
 * caption, a short `description` as the second line (unless `details` shows it under the tiles),
 * its `picture` and, with `triggerIcons`, its `icon` for the closed field; when some options have a
 * picture, those without one are rows under the grid (Detail level's Auto). The option's DOM value
 * is the tile's value and its `data-option-value`, as the list's.
 */
export function galleryEntries<V>(
  options: readonly FieldOption<V>[],
  { triggerIcons = false, details = false }: Pick<FieldGallery, 'triggerIcons' | 'details'> = {},
): {
  tiles: GalleryOption[]
  rows: GalleryRow[]
} {
  const pictured = options.some(hasGalleryPicture)
  const tiles: GalleryOption[] = []
  const rows: GalleryRow[] = []
  options.forEach((option, index) => {
    const key = optionKey(option, index)
    const common = {
      value: key,
      title: option.label,
      ...(option.disabled ? { disabled: true } : {}),
      itemProps: { 'data-option-value': key },
    }
    if (pictured && !hasGalleryPicture(option)) {
      rows.push(common)
      return
    }
    const picture = optionPicture(option)
    tiles.push({
      ...common,
      // With `details` the description shows under the tiles instead (GP3).
      ...(!details && option.description && option.description.length <= GALLERY_SECONDARY_MAX
        ? { secondary: option.description }
        : {}),
      ...(picture !== undefined && picture !== null ? { picture } : {}),
      ...(triggerIcons && option.icon !== undefined && option.icon !== null
        ? { icon: option.icon }
        : {}),
    })
  })
  return { tiles, rows }
}

/**
 * Whether an option has a tile picture: a `picture` node, or a `pictureKey` (gallery rollout,
 * `GR-S`; a key counts even before its drawing exists, so the tiles/rows split does not change
 * when the drawing lands; the tile then shows its caption only).
 */
const hasGalleryPicture = (option: FieldOption<unknown>): boolean =>
  (option.picture !== undefined && option.picture !== null) || !!option.pictureKey

/** An option's tile picture: its `picture`, or else the drawing of its `pictureKey`. */
const optionPicture = (option: FieldOption<unknown>): ReactNode =>
  option.picture !== undefined && option.picture !== null
    ? option.picture
    : galleryPicture(option.pictureKey)

/** The action bar width of a `wide` gallery's trigger: a glyph and a long name (WLG6). */
const WIDE_GALLERY_BAR_PX = 200

/**
 * The description under the tiles of the option keyed `key` (GP3, WLG5): its label as title and its
 * `description`; nothing when it has none.
 */
function galleryOptionDetails<V>(options: readonly FieldOption<V>[], key: string): ReactNode {
  const index = options.findIndex((option, at) => optionKey(option, at) === key)
  const option = options[index]
  return option?.description ? (
    <GalleryDetails title={option.label}>{option.description}</GalleryDetails>
  ) : null
}

/** Switch row rendered inside a `GalleryPicker` popover between the tile grid and details. */
export function GalleryPopoverToggleRow({ toggle }: { toggle: FieldPopoverToggle }) {
  const id = useId()
  const checked = useSyncExternalStore(toggle.subscribe, toggle.read, toggle.read)
  return (
    // The standard 28 px row. `m-0!`: the app's unlayered `label` margin would make it taller.
    <div className="flex h-7 items-center justify-between gap-2">
      <label
        htmlFor={id}
        className="m-0! flex-1 cursor-pointer text-xs leading-7 font-medium text-foreground select-none"
      >
        {toggle.label}
      </label>
      <Switch
        id={id}
        checked={checked}
        onCheckedChange={toggle.write}
        aria-label={toggle.label}
        data-location-line-move-switch=""
      />
    </div>
  )
}

/**
 * The gallery form of a select (GQ3): `GalleryPicker` in the field's or the bar's look; Mixed and
 * a missing value show as the trigger's placeholder, as the searchable picker's.
 */
function GallerySelect<V>({
  label,
  ariaLabel,
  value,
  mixed = false,
  disabled,
  compact,
  description,
  override,
  options,
  format,
  trailing,
  gallery,
  popoverToggle,
  onCommit,
}: ControlProps<V> & {
  options: readonly FieldOption<V>[]
  format?: (value: V) => string
  trailing?: FieldTrailing
  gallery: FieldGallery
  popoverToggle?: FieldPopoverToggle
}) {
  const [error, setError] = useState<string | null>(null)
  const index = mixed ? -1 : options.findIndex((option) => option.value === value)
  const { tiles, rows } = galleryEntries(options, gallery)
  return (
    <ControlFrame
      label={label}
      compact={compact}
      width="select"
      description={description}
      error={error}
      override={override}
      trailing={trailing}
      {...(gallery.wide ? { barWidthPx: WIDE_GALLERY_BAR_PX } : {})}
    >
      <GalleryPicker
        look={compact ? 'bar' : 'field'}
        aria-label={ariaLabel ?? label}
        disabled={disabled}
        options={tiles}
        {...(rows.length ? { rows } : {})}
        {...(gallery.columns ? { columns: gallery.columns } : {})}
        {...(gallery.tileWidthRem ? { tileWidthRem: gallery.tileWidthRem } : {})}
        {...(popoverToggle
          ? { betweenGridAndDetails: <GalleryPopoverToggleRow toggle={popoverToggle} /> }
          : {})}
        {...(gallery.details
          ? {
              details: ({ value: shown }: { value: string }) =>
                galleryOptionDetails(options, shown),
              ...(gallery.fixedDetailsLines
                ? { fixedDetailsLines: gallery.fixedDetailsLines }
                : {}),
            }
          : {})}
        // In the bar, a choice leaves the focus off the trigger: the canvas keys work next, as
        // for the bar's other pickers.
        leaveFocusOnChoose={!!compact}
        value={index >= 0 ? optionKey(options[index], index) : null}
        placeholder={
          mixed ? MIXED_LABEL : value === undefined ? 'Choose…' : (format?.(value) ?? String(value))
        }
        onValueChange={(key) => {
          const result = selectCommit(options, key, value, mixed)
          if (result.kind === 'commit') setError(onCommit(result.value) || null)
        }}
      />
    </ControlFrame>
  )
}

function ListSelect<V>({
  label,
  ariaLabel,
  value,
  mixed = false,
  disabled,
  compact,
  description,
  override,
  options,
  format,
  trailing,
  onCommit,
}: ControlProps<V> & {
  options: readonly FieldOption<V>[]
  format?: (value: V) => string
  trailing?: FieldTrailing
}) {
  const [error, setError] = useState<string | null>(null)
  const { entries, selected } = selectEntries(options, value, mixed, format)
  return (
    <ControlFrame
      label={label}
      compact={compact}
      width="select"
      description={description}
      error={error}
      override={override}
      trailing={trailing}
    >
      <FieldInputAdapter
        kind="select"
        aria-label={ariaLabel ?? label}
        disabled={disabled}
        value={selected}
        onValueChange={(key) => {
          const result = selectCommit(options, key, value, mixed)
          if (result.kind === 'commit') setError(onCommit(result.value) || null)
        }}
      >
        {entries.map((entry) => (
          <option key={entry.key} value={entry.key} disabled={entry.disabled}>
            {entry.icon ? (
              // Icons at the list's text size, in the list and on the trigger (which copies them).
              <span className="flex items-center gap-2 [&_svg]:size-4 [&_svg]:shrink-0">
                {entry.icon}
                {entry.label}
              </span>
            ) : (
              entry.label
            )}
          </option>
        ))}
      </FieldInputAdapter>
    </ControlFrame>
  )
}

/**
 * The searchable picker of a select (LO3): `RecordPicker` with a search field, the current choice
 * checked, disabled choices with their reason and the option's DOM value as `data-option-value`
 * (as the list's, so tests address both alike). Mixed and a missing value show as the trigger's
 * placeholder.
 */
function SearchableSelect<V>({
  label,
  ariaLabel,
  value,
  mixed = false,
  disabled,
  compact,
  description,
  override,
  options,
  format,
  trailing,
  detail,
  onCommit,
}: ControlProps<V> & {
  options: readonly FieldOption<V>[]
  format?: (value: V) => string
  trailing?: FieldTrailing
  detail?: (option: FieldOption<V>) => string | undefined
}) {
  const [error, setError] = useState<string | null>(null)
  const index = mixed ? -1 : options.findIndex((option) => option.value === value)
  const selected = options[index]
  const key = selected ? optionKey(selected, index) : ''
  const name = ariaLabel ?? label
  return (
    <ControlFrame
      label={label}
      compact={compact}
      width="select"
      description={description}
      error={error}
      override={override}
      trailing={trailing}
    >
      <RecordPicker
        look={compact ? 'bar' : 'field'}
        aria-label={name}
        searchPlaceholder={`Search ${name.toLowerCase()}…`}
        disabled={disabled}
        value={key}
        placeholder={
          mixed ? MIXED_LABEL : value === undefined ? 'Choose…' : (format?.(value) ?? String(value))
        }
        groups={
          selected
            ? [
                {
                  id: 'options',
                  options: [
                    { value: key, title: selected.label, icon: selected.icon || undefined },
                  ],
                },
              ]
            : []
        }
        getMenuGroups={() => [
          {
            id: 'options',
            options: options.map((option, at) => {
              const optionValue = optionKey(option, at)
              const trailingText = detail?.(option)
              return {
                value: optionValue,
                title: option.label,
                ...(option.aliases?.length ? { keywords: option.aliases } : {}),
                ...(option.disabled ? { disabled: true } : {}),
                ...(option.description ? { description: option.description } : {}),
                ...(option.icon ? { icon: option.icon } : {}),
                ...(trailingText ? { trailing: trailingText } : {}),
                itemProps: { 'data-option-value': optionValue },
              }
            }),
          },
        ]}
        onValueChange={(key) => {
          const result = selectCommit(options, key, value, mixed)
          if (result.kind === 'commit') setError(onCommit(result.value) || null)
        }}
      />
    </ControlFrame>
  )
}

/**
 * The select control's `picker` (MEP pickers): `TypeSelect`'s look over plain options. A trigger
 * with the option's icon, its label (Mixed, or the formatted missing value, muted) and the state
 * chip; a popover with search, the context line, group headings in order of first appearance, each
 * row's icon, label, badge and `detail` at its end, and disabled options greyed with their
 * `description` as the reason on the row. Rows carry `data-option-value` as the list's.
 */
function PickerSelect<V>({
  label,
  ariaLabel,
  value,
  mixed = false,
  disabled,
  compact,
  description,
  override,
  options,
  format,
  trailing,
  detail,
  picker,
  onCommit,
}: ControlProps<V> & {
  options: readonly FieldOption<V>[]
  format?: (value: V) => string
  trailing?: FieldTrailing
  detail?: (option: FieldOption<V>) => string | undefined
  picker: OptionPickerLook
}) {
  const [open, setOpen] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const entries = options.map((option, index) => ({ option, key: optionKey(option, index) }))
  const index = mixed ? -1 : options.findIndex((option) => option.value === value)
  const current = index >= 0 ? entries[index] : undefined
  const name = ariaLabel ?? label
  const search = picker.search ?? `Search ${name.toLowerCase()}…`
  const choose = (key: string) => {
    setOpen(false)
    const result = selectCommit(options, key, value, mixed)
    if (result.kind === 'commit') setError(onCommit(result.value) || null)
  }
  return (
    <ControlFrame
      label={label}
      compact={compact}
      width="select"
      description={description}
      error={error}
      override={override}
      trailing={trailing}
    >
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button
            type="button"
            role="combobox"
            data-option-picker={picker.wide ? 'wide' : picker.narrow ? 'narrow' : ''}
            aria-expanded={open}
            aria-label={name}
            variant="transparent"
            size="sm"
            disabled={disabled}
            className="builder-field-input w-full min-w-0 justify-start gap-2 px-2 [&_svg]:shrink-0"
          >
            {current?.option.icon}
            <span
              className={cn(
                'min-w-0 flex-1 truncate text-left text-xs',
                !current && 'text-muted-foreground',
              )}
            >
              {current
                ? current.option.label
                : mixed
                  ? MIXED_LABEL
                  : value === undefined
                    ? 'Choose…'
                    : (format?.(value) ?? String(value))}
            </span>
            <PickerBadge text={picker.chip} data-option-picker-chip="" />
            <ChevronDown className="size-3.5 shrink-0 opacity-50" />
          </Button>
        </PopoverTrigger>
        <PopoverContent
          align="start"
          className="w-(--radix-popover-trigger-width) min-w-72 p-0"
          data-option-picker-list=""
        >
          <Command defaultValue={current?.key}>
            <CommandInput aria-label={search} placeholder={search} />
            {picker.context && <PickerContext>{picker.context}</PickerContext>}
            <CommandList>
              <CommandEmpty>Nothing found</CommandEmpty>
              {mixed && (
                <CommandGroup>
                  <CommandItem value="__mixed" disabled data-option-value="">
                    {MIXED_LABEL}
                  </CommandItem>
                </CommandGroup>
              )}
              {pickerGroups(entries, (entry) => entry.option.group).map((group) => (
                <CommandGroup key={group.heading ?? ''} heading={group.heading}>
                  {group.items.map(({ option, key }) => {
                    const reason = option.disabled ? option.description : undefined
                    const end = option.detail ?? detail?.(option)
                    return (
                      <PickerCompactRow
                        key={key}
                        value={key}
                        keywords={[
                          option.label,
                          ...(option.aliases ?? []),
                          ...(end ? [end] : []),
                          ...(option.group ? [option.group] : []),
                        ]}
                        data-option-value={key}
                        disabled={option.disabled}
                        icon={option.icon}
                        title={option.label}
                        reason={reason}
                        {...(!option.disabled && option.description
                          ? { description: option.description }
                          : {})}
                        badge={option.badge}
                        detail={end}
                        selected={current?.key === key}
                        selectionMode="check"
                        onSelect={() => choose(key)}
                      />
                    )
                  })}
                </CommandGroup>
              ))}
            </CommandList>
          </Command>
        </PopoverContent>
      </Popover>
    </ControlFrame>
  )
}

/** A checkbox row; indeterminate while Mixed, and any click sets one value on every item. */
/** A boolean as a switch (`role="switch"`); Mixed shows it off with "Mixed" as its description. */
export function SwitchField({
  label,
  ariaLabel,
  value,
  mixed = false,
  disabled,
  compact,
  description,
  override,
  onCommit,
}: ControlProps<boolean>) {
  const [error, setError] = useState<string | null>(null)
  return (
    <ControlFrame
      label={label}
      compact={compact}
      width="count"
      description={mixed ? MIXED_LABEL : description}
      error={error}
      override={override}
    >
      <Switch
        aria-label={ariaLabel ?? label}
        disabled={disabled}
        title={disabled ? description : undefined}
        checked={!mixed && !!value}
        onCheckedChange={(checked) => setError(onCommit(checked) || null)}
      />
    </ControlFrame>
  )
}

export function CheckboxField({
  label,
  ariaLabel,
  value,
  mixed = false,
  disabled,
  compact,
  description,
  override,
  onCommit,
}: ControlProps<boolean>) {
  const [error, setError] = useState<string | null>(null)
  return (
    <ControlFrame
      label={label}
      compact={compact}
      width="count"
      description={description}
      error={error}
      override={override}
    >
      <Checkbox
        aria-label={ariaLabel ?? label}
        disabled={disabled}
        checked={mixed ? 'indeterminate' : !!value}
        onCheckedChange={(checked) => setError(onCommit(checked === true) || null)}
      />
    </ControlFrame>
  )
}

/** Free text: Enter or blur commits a changed value, Escape restores; Mixed shows the placeholder. */
export function TextField({
  label,
  ariaLabel,
  value,
  mixed = false,
  disabled,
  compact,
  description,
  override,
  placeholder,
  inputMode,
  numericKind,
  maxLength,
  validate,
  onCommit,
}: ControlProps<string> & {
  placeholder?: string
  numericKind?: 'length' | 'angle' | 'number' | 'integer' | 'slope' | 'scale'
  inputMode?: 'decimal'
  maxLength?: number
  validate?: (text: string) => string | null
}) {
  const shown = mixed ? '' : (value ?? '')
  const [draft, setDraft] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const commit = () => {
    if (draft === null) return
    if (draft === shown || (mixed && draft === '')) {
      setDraft(null)
      setError(null)
      return
    }
    const message = validate?.(draft) ?? onCommit(draft) ?? null
    setError(message || null)
    if (!message) setDraft(null)
  }
  return (
    <ControlFrame
      label={label}
      compact={compact}
      width="select"
      description={description}
      error={error}
      override={override}
    >
      <FieldInputAdapter
        kind="text"
        numericKind={numericKind}
        aria-label={ariaLabel ?? label}
        aria-invalid={!!error}
        disabled={disabled}
        value={draft ?? shown}
        placeholder={mixed ? MIXED_LABEL : placeholder}
        inputMode={inputMode}
        maxLength={maxLength}
        onChange={(event) => {
          setDraft(event.target.value)
          setError(null)
        }}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault()
            event.stopPropagation()
            commit()
          } else if (event.key === 'Escape') {
            event.preventDefault()
            event.stopPropagation()
            leaveFieldOnEscape(event.currentTarget, () => {
              setDraft(null)
              setError(null)
            })
          }
        }}
      />
    </ControlFrame>
  )
}
