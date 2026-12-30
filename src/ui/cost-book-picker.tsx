/**
 * The one cost book picker: the assemblies and items of the estimate and of every cost book, with
 * All / Assemblies / Items and a source select on top, the records under their book's
 * classification, Current and Suggested pinned. Every place that prices or picks a cost book record
 * draws this (the condition's Priced by, the Pricing table and the template's cells, New family
 * from cost book, the Estimator's dialogs); each maps its records to `CostBookPickerRecord`.
 * Design-free.
 */
import { Boxes, Package, TriangleAlert } from 'lucide-react'
import type { ReactNode } from 'react'
import {
  FilterPicker,
  type FilterPickerProps,
  type FilterPickerRecord,
  type FilterPickerSection,
} from './filter-picker'

export type CostRecordKind = 'assembly' | 'item'

/** A record of a source, as the picker lists it. */
export interface CostBookPickerRecord {
  /** The value the place picks by (its own key). */
  value: string
  /** The source's id (a book's document id, `estimate`). */
  source: string
  kind: CostRecordKind
  code: string
  /** An assembly's name or an item's description. */
  name: string
  /** Its heading within the source: the book's classification ("09 21 Gypsum board assemblies"). */
  group?: string
  /** The condition kind an assembly is taken off with (`area`, `linear`, …), for Suggested. */
  takeoffKind?: string
  /** A right-aligned text (a cost). */
  trailing?: string
  disabled?: boolean
  /** Why it is disabled, as its secondary. */
  note?: string
}

export const COST_RECORD_KINDS: readonly { value: CostRecordKind; label: string }[] = [
  { value: 'assembly', label: 'Assemblies' },
  { value: 'item', label: 'Items' },
]

export const costRecordIcon = (kind: CostRecordKind): ReactNode =>
  kind === 'assembly' ? <Boxes aria-hidden="true" /> : <Package aria-hidden="true" />

/** The title every place shows: the code, then the name. */
export const costRecordTitle = (record: Pick<CostBookPickerRecord, 'code' | 'name'>) =>
  record.code ? `${record.code} ${record.name}` : record.name

/** A record as a row of the list (a grid column's picker lists these too). */
export const costBookOption = (record: CostBookPickerRecord): FilterPickerRecord => ({
  value: record.value,
  title: costRecordTitle(record),
  kind: record.kind,
  source: record.source,
  group: record.group,
  icon: costRecordIcon(record.kind),
  ...(record.trailing ? { trailing: record.trailing } : {}),
  ...(record.disabled ? { disabled: true } : {}),
  ...(record.note ? { secondary: record.note } : {}),
  keywords: [record.code, record.kind === 'assembly' ? 'assembly' : 'item'],
})

export interface CostBookPickerProps
  extends Omit<
    FilterPickerProps,
    'records' | 'pinned' | 'kinds' | 'sources' | 'onValueChange' | 'triggerHint'
  > {
  records: readonly CostBookPickerRecord[]
  /** The sources in their order (This estimate, then the books). */
  sources: readonly { id: string; name: string }[]
  /** The kinds the place takes; both by default. */
  kinds?: readonly CostRecordKind[]
  /** What the condition is drawn as: its assemblies are suggested first. */
  suggestFor?: string
  /** The chosen value names no record any more: shown under Current, disabled. */
  missing?: { label: string }
  /** Rows above the records ("None (unpriced)", "No cell"). */
  extra?: readonly FilterPickerRecord[]
  onValueChange(value: string, record: CostBookPickerRecord | null): void
}

/** The sections above the records: the extras, Current and Suggested. */
export function costBookPinned(
  records: readonly CostBookPickerRecord[],
  value: string,
  options: {
    suggestFor?: string
    missing?: { label: string }
    extra?: readonly FilterPickerRecord[]
    severalSources?: boolean
    sourceName?: (id: string) => string
  },
): FilterPickerSection[] {
  const pinned: FilterPickerSection[] = []
  if (options.extra?.length) pinned.push({ id: 'extra', options: options.extra })
  const current = records.find((record) => record.value === value)
  if (current)
    pinned.push({
      id: 'current',
      heading: 'Current',
      options: [
        {
          ...costBookOption(current),
          ...(options.severalSources && options.sourceName
            ? { secondary: options.sourceName(current.source) }
            : {}),
        },
      ],
    })
  else if (value && options.missing)
    pinned.push({
      id: 'current',
      heading: 'Current',
      options: [
        {
          value,
          title: options.missing.label,
          disabled: true,
          icon: <TriangleAlert aria-hidden="true" className="text-(--severity-warning-fg)" />,
        },
      ],
    })
  if (options.suggestFor) {
    const suggested = records
      .filter(
        (record) =>
          record.kind === 'assembly' &&
          record.takeoffKind === options.suggestFor &&
          record.value !== value &&
          !record.disabled,
      )
      .slice(0, 5)
    if (suggested.length)
      pinned.push({
        id: 'suggested',
        heading: 'Suggested',
        options: suggested.map((record) => ({
          ...costBookOption(record),
          ...(options.severalSources && options.sourceName
            ? { secondary: options.sourceName(record.source) }
            : {}),
        })),
      })
  }
  return pinned
}

export function CostBookPicker({
  records,
  sources,
  kinds = ['assembly', 'item'],
  suggestFor,
  missing,
  extra,
  onValueChange,
  placeholder,
  searchPlaceholder = 'Code, name or class',
  emptyText = 'No assembly or item found',
  ...rest
}: CostBookPickerProps) {
  const offered = records.filter((record) => kinds.includes(record.kind))
  const used = sources.filter((source) => offered.some((record) => record.source === source.id))
  const sourceName = (id: string) => sources.find((source) => source.id === id)?.name ?? id
  const severalSources = used.length > 1
  const current = offered.find((record) => record.value === rest.value)
  return (
    <FilterPicker
      {...rest}
      placeholder={
        placeholder ??
        (kinds.length > 1
          ? 'Choose an assembly or item'
          : kinds[0] === 'assembly'
            ? 'Choose an assembly'
            : 'Choose an item')
      }
      searchPlaceholder={searchPlaceholder}
      emptyText={emptyText}
      records={offered.map(costBookOption)}
      pinned={costBookPinned(offered, rest.value, {
        suggestFor,
        missing,
        extra,
        severalSources,
        sourceName,
      })}
      kinds={COST_RECORD_KINDS.filter((kind) => kinds.includes(kind.value))}
      sources={used}
      triggerHint={severalSources && current ? sourceName(current.source) : undefined}
      onValueChange={(value) =>
        onValueChange(value, offered.find((record) => record.value === value) ?? null)
      }
    />
  )
}
