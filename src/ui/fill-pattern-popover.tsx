/**
 * The Pattern popover shared by the builder's filled regions (Foreground and Background,
 * `PatternLayerRows`) and the PDF app's fill patterns (`PdfFillPatternField`): one trigger with the
 * pattern's thumbnail and name opening the list of patterns, and under it the pattern's parts
 * (Color, Spacing on `NumberSlider`, Angle on `AngleDial`) in `FillPatternParts`. Each app writes
 * its own parts; this module draws the list, the trigger and the frame. Reads only the shared
 * pattern module, so the PDF app may import it.
 */
import { ChevronDown } from 'lucide-react'
import { type ReactNode, useState } from 'react'
import {
  REGION_FILL_PATTERN_NAMES,
  REGION_FILL_PATTERNS,
  type RegionFillPattern,
} from '../model/fill-patterns'
import { Button } from './components/button'
import {
  Command,
  CommandDetailItem,
  CommandGroup,
  CommandItem,
  CommandList,
} from './components/command'
import { Popover, PopoverContent, PopoverTrigger } from './components/popover'
import { FieldPanel } from './field-panel'
import { FillPatternNoneIcon, FillPatternPreview } from './fill-pattern-preview'
import { cn } from './lib/utils'
import { MIXED_PLACEHOLDER } from './measurement-field'

const MIXED_VALUE = '__mixed'
const UNSET_VALUE = '__unset'
const FOOTER_VALUE = '__footer'

/**
 * Entries after the built-in patterns (the builder's pattern records), in a group of their own;
 * values never equal a built-in key.
 */
export interface FillPatternExtraEntries {
  entries: readonly { value: string; name: string; icon: ReactNode }[]
  /** The chosen entry's value; while set, no built-in shows the check. */
  selected?: string | undefined
  onSelect: (value: string) => void
}

/** A last entry that opens something instead of choosing ("Edit…"). */
export interface FillPatternFooter {
  label: string
  onSelect: () => void
}

/** An entry before the patterns for no own pattern ("By material"): chosen while `value` is undefined. */
export interface FillPatternUnset {
  label: string
  /** The field has no own pattern (else `value` undefined is Mixed). */
  selected: boolean
  onSelect: () => void
}

/** An empty box of a thumbnail's size, so entries without an icon line up. */
const EMPTY_ICON = <span aria-hidden="true" className="block size-3.5 shrink-0" />

/** A pattern's thumbnail; None's is a box struck through in red. */
export const fillPatternIcon = (pattern: RegionFillPattern) =>
  pattern === 'none' ? <FillPatternNoneIcon /> : <FillPatternPreview pattern={pattern} />

export interface FillPatternListProps {
  /** The list's name ("Pattern", "Foreground pattern"). */
  label: string
  /** The entries in order, None first where offered. */
  patterns: readonly RegionFillPattern[]
  /** Undefined while Mixed, or while `unset` is selected. */
  value: RegionFillPattern | undefined
  /** The entry for no own pattern, first in the list. */
  unset?: FillPatternUnset
  /** Entries after the built-ins (a design's pattern records). */
  extra?: FillPatternExtraEntries
  /** A last entry ("Edit…"). */
  footer?: FillPatternFooter
  disabled?: boolean
  onSelect: (pattern: RegionFillPattern) => void
}

/** The patterns with their thumbnails and a check on the current one; Mixed as a disabled entry. */
export function FillPatternList({
  label,
  patterns,
  value,
  unset,
  extra,
  footer,
  disabled,
  onSelect,
}: FillPatternListProps) {
  const chosen = extra?.selected
  const mixed = value === undefined && !unset?.selected && chosen === undefined
  return (
    <Command value={chosen ?? value ?? (mixed ? MIXED_VALUE : UNSET_VALUE)}>
      <CommandList aria-label={label}>
        <CommandGroup>
          {mixed && (
            <CommandItem value={MIXED_VALUE} disabled>
              {MIXED_PLACEHOLDER}
            </CommandItem>
          )}
          {unset && (
            <CommandDetailItem
              value={UNSET_VALUE}
              keywords={[unset.label]}
              icon={EMPTY_ICON}
              title={unset.label}
              selected={unset.selected}
              selectionMode="check"
              disabled={disabled}
              onSelect={unset.onSelect}
            />
          )}
          {patterns.map((pattern) => (
            <CommandDetailItem
              key={pattern}
              value={pattern}
              keywords={[REGION_FILL_PATTERN_NAMES[pattern]]}
              icon={fillPatternIcon(pattern)}
              title={REGION_FILL_PATTERN_NAMES[pattern]}
              selected={chosen === undefined && pattern === value}
              selectionMode="check"
              disabled={disabled}
              onSelect={() => onSelect(pattern)}
            />
          ))}
        </CommandGroup>
        {extra && extra.entries.length > 0 && (
          <CommandGroup>
            {extra.entries.map((entry) => (
              <CommandDetailItem
                key={entry.value}
                value={entry.value}
                keywords={[entry.name]}
                icon={entry.icon}
                title={entry.name}
                selected={entry.value === chosen}
                selectionMode="check"
                disabled={disabled}
                onSelect={() => extra.onSelect(entry.value)}
              />
            ))}
          </CommandGroup>
        )}
        {footer && (
          <CommandGroup>
            <CommandDetailItem
              value={FOOTER_VALUE}
              keywords={[footer.label]}
              icon={EMPTY_ICON}
              title={footer.label}
              onSelect={footer.onSelect}
            />
          </CommandGroup>
        )}
      </CommandList>
    </Command>
  )
}

/**
 * The pattern's parts under the list: a narrow horizontal field panel (the rows are the caller's,
 * `FieldPanelRow` or the builder's `StyleFieldRow`). Nothing without children.
 */
export function FillPatternParts({ children }: { children?: ReactNode }) {
  if (!children) return null
  return (
    <div className="border-t border-border/50 px-3 py-2">
      <FieldPanel orientation="horizontal" defaultLabelWidth={84}>
        {children}
      </FieldPanel>
    </div>
  )
}

/** The typed value's width of the parts' Spacing and Angle (`NumberSlider`, `AngleDial`). */
export const FILL_PATTERN_PART_INPUT_CLASS = 'w-24'

export interface FillPatternPopoverProps {
  /** The trigger's name ("Pattern", "Foreground pattern"). */
  label: string
  /** Undefined while Mixed, or while the field has no own pattern (`unsetLabel`). */
  value: RegionFillPattern | undefined
  /** The name shown for an undefined `value` that is not Mixed ("By material"). */
  unsetLabel?: string
  /** Whether an undefined `value` is Mixed; by default it is. */
  mixed?: boolean
  /** The trigger's name and thumbnail in place of `value`'s (a chosen pattern record). */
  display?: { name: string; icon: ReactNode }
  disabled?: boolean
  /** The action bar's compact trigger (its name as the title, not the row's width). */
  bar?: boolean
  /** The trigger's classes in place of the field look (a table cell). */
  triggerClassName?: string
  open: boolean
  onOpenChange: (open: boolean) => void
  /** The popover's body: `FillPatternList` and `FillPatternParts`. */
  children: ReactNode
}

/** The trigger (thumbnail, name, chevron) and the popover holding the list and the parts. */
export function FillPatternPopover({
  label,
  value,
  unsetLabel,
  mixed = value === undefined,
  display,
  disabled,
  bar,
  triggerClassName,
  open,
  onOpenChange,
  children,
}: FillPatternPopoverProps) {
  const name = display
    ? display.name
    : value !== undefined
      ? REGION_FILL_PATTERN_NAMES[value]
      : mixed || unsetLabel === undefined
        ? MIXED_PLACEHOLDER
        : unsetLabel
  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          role="combobox"
          aria-expanded={open}
          aria-label={label}
          variant="transparent"
          size="sm"
          disabled={disabled}
          title={bar ? name : undefined}
          className={
            triggerClassName ??
            cn('builder-field-input min-w-0 justify-start gap-2 px-2', !bar && 'w-full')
          }
        >
          {/* By material and Mixed keep an empty box, so the names line up. */}
          {display ? display.icon : value === undefined ? EMPTY_ICON : fillPatternIcon(value)}
          <span className="min-w-0 flex-1 truncate text-left text-xs">{name}</span>
          <ChevronDown className="size-3.5 shrink-0 opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-80 p-0">
        {children}
      </PopoverContent>
    </Popover>
  )
}

/**
 * A pattern alone (no parts) on the Pattern popover: the parameter editor's fill pattern values.
 * Choosing a pattern closes it.
 */
export function FillPatternPicker({
  label,
  value,
  disabled,
  triggerClassName,
  onSelect,
}: {
  label: string
  value: RegionFillPattern | undefined
  disabled?: boolean
  triggerClassName?: string
  onSelect: (pattern: RegionFillPattern) => void
}) {
  const [open, setOpen] = useState(false)
  return (
    <FillPatternPopover
      label={label}
      value={value}
      // A value that is no pattern reads empty, not Mixed.
      unsetLabel=""
      mixed={false}
      disabled={disabled}
      triggerClassName={triggerClassName}
      open={open}
      onOpenChange={setOpen}
    >
      <FillPatternList
        label={label}
        patterns={REGION_FILL_PATTERNS}
        value={value}
        disabled={disabled}
        onSelect={(next) => {
          if (next !== value) onSelect(next)
          setOpen(false)
        }}
      />
    </FillPatternPopover>
  )
}
