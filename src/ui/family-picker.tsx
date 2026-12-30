/**
 * The family picker (the cost book picker's look for families): the takeoff families under their
 * parent family's heading, a search, a filter of where they come from when there are several (this
 * project, a template), "No family" and Current pinned, "New family…" under the list. Every
 * single-family pick draws this (the condition dialog's Family, the quick condition form, the
 * Inspector's Family, Move to family, the Unsorted bar and its Family cells). Design-free: each
 * place maps its families to `FamilyPickerFamily`.
 */
import { FolderTree } from 'lucide-react'
import type { RecordPickerFooter } from './record-picker'
import {
  FilterPicker,
  type FilterPickerProps,
  type FilterPickerRecord,
  type FilterPickerSection,
} from './filter-picker'

export interface FamilyPickerFamily {
  id: string
  /** Its own name ("CIP walls"). */
  name: string
  /** Its parents' names, outermost first (["Walls"]); empty at the top level. */
  path?: readonly string[]
  /** Where it comes from, for the source filter (a template's id, `project`). */
  source?: string
  /** "Not priced yet", a trade: muted after the name. */
  note?: string
  disabled?: boolean
}

/** One family as a row: the leaf name, grouped under its parents' path. */
export const familyPickerRecord = (family: FamilyPickerFamily): FilterPickerRecord => ({
  value: family.id,
  title: family.name,
  display: [...(family.path ?? []), family.name].join(' › '),
  group: family.path?.length ? family.path.join(' › ') : 'Top level',
  source: family.source,
  icon: <FolderTree aria-hidden="true" />,
  ...(family.note ? { secondary: family.note } : {}),
  ...(family.disabled ? { disabled: true } : {}),
  keywords: [...(family.path ?? [])],
})

export interface FamilyPickerProps
  extends Omit<FilterPickerProps, 'records' | 'pinned' | 'kinds' | 'onValueChange' | 'footer'> {
  families: readonly FamilyPickerFamily[]
  /** The value of "No family" when the place offers it, and its label. */
  none?: { value: string; label?: string }
  /** Rows above the families ("New: Footings" of a seed). */
  extra?: readonly FilterPickerRecord[]
  /** "New family…" (and others, "Apply a template…") under the list. */
  actions?: readonly RecordPickerFooter[]
  onValueChange(value: string): void
}

/** The sections above the families: the extras, No family, Current. */
export function familyPinned(
  families: readonly FamilyPickerFamily[],
  value: string,
  none?: { value: string; label?: string },
  extra?: readonly FilterPickerRecord[],
): FilterPickerSection[] {
  const pinned: FilterPickerSection[] = []
  const top: FilterPickerRecord[] = [
    ...(none ? [{ value: none.value, title: none.label ?? 'No family' }] : []),
    ...(extra ?? []),
  ]
  if (top.length) pinned.push({ id: 'none', options: top })
  const current = families.find((family) => family.id === value)
  if (current)
    pinned.push({ id: 'current', heading: 'Current', options: [familyPickerRecord(current)] })
  return pinned
}

export function FamilyPicker({
  families,
  none,
  extra,
  actions,
  onValueChange,
  placeholder = 'Choose a family',
  searchPlaceholder = 'Family name',
  emptyText = 'No family found',
  ...rest
}: FamilyPickerProps) {
  return (
    <FilterPicker
      {...rest}
      placeholder={placeholder}
      searchPlaceholder={searchPlaceholder}
      emptyText={emptyText}
      records={families.map(familyPickerRecord)}
      pinned={familyPinned(families, rest.value, none, extra)}
      footer={actions}
      onValueChange={(value) => onValueChange(value)}
    />
  )
}
