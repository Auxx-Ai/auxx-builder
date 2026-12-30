/**
 * The Takeoff section's Filter button and popover, on the Inspect card's How this is read (a
 * `Popover` on the card's surface): Pages and Category choose what the totals count, Only used here
 * also leaves out the conditions those totals find empty. Every change applies at once, so the
 * footer has Clear and no Apply. What is on stays in the line under the toolbar
 * (`takeoffFiltersNote`): page totals never read as the whole PDF's.
 */
import { PressedButtons } from '../../ui/components/pressed-buttons'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from '../../ui/components/select'
import { Switch } from '../../ui/components/switch'
import { FieldPanelRow } from '../../ui/field-panel'
import { FILTER_ROW, FiltersButton } from '../../ui/section-filters-button'
import type { PdfTakeoffZoneRef } from '../model/takeoff'

export { FILTER_ROW, FiltersButton }

export type TakeoffPageScope = 'page' | 'all'

/** The Takeoff section's filters: view state per tab, not saved. */
export interface TakeoffFilters {
  /** The pages the totals count. */
  scope: TakeoffPageScope
  /** The zone the totals count, or null for every category. */
  zone: PdfTakeoffZoneRef | null
  /** Leaves out the conditions with no objects in `scope` and `zone`. */
  onlyUsed: boolean
}

export const NO_TAKEOFF_FILTERS: TakeoffFilters = { scope: 'all', zone: null, onlyUsed: false }

export const PAGE_SCOPES = [
  { value: 'page', label: 'This page' },
  { value: 'all', label: 'All pages' },
] as const
const ALL_ZONES = 'all-zones'
/** A zone's select value: `<set id>\n<name>`. */
const zoneValue = (zone: PdfTakeoffZoneRef) => `${zone.fieldId}\n${zone.name}`

/** What is on, for the line under the toolbar: empty with every filter off. */
export function takeoffFiltersNote({ scope, zone, onlyUsed }: TakeoffFilters): string {
  return [scope === 'page' && 'This page', zone?.name, onlyUsed && 'Only used']
    .filter(Boolean)
    .join(' · ')
}

export function TakeoffFiltersButton({
  filters,
  zoneOptions,
  onChange,
}: {
  filters: TakeoffFilters
  /** The category sets with their zone names; a set without names is not offered. */
  zoneOptions: readonly { set: { id: string; name: string }; names: readonly string[] }[]
  onChange: (patch: Partial<TakeoffFilters>) => void
}) {
  const { scope, zone, onlyUsed } = filters
  const active = [scope === 'page', !!zone, onlyUsed].filter(Boolean).length
  return (
    <FiltersButton
      active={active}
      onClear={() => onChange(NO_TAKEOFF_FILTERS)}
      triggerData={{ 'data-takeoff-filter': true }}
    >
      <FieldPanelRow title="Pages" className={FILTER_ROW}>
        <PressedButtons
          label="Totals of"
          options={PAGE_SCOPES}
          value={scope}
          onValueChange={(next) => onChange({ scope: next })}
          className="gap-0.5 text-[11px]"
        />
      </FieldPanelRow>
      {zoneOptions.some((option) => option.names.length) && (
        <FieldPanelRow title="Category" className={FILTER_ROW}>
          <Select
            value={zone ? zoneValue(zone) : ALL_ZONES}
            onValueChange={(value) => {
              if (value === ALL_ZONES) return onChange({ zone: null })
              const [fieldId, ...rest] = value.split('\n')
              onChange({ zone: { fieldId, name: rest.join('\n') } })
            }}
          >
            <SelectTrigger size="xs" aria-label="Category" className="w-full min-w-0 rounded-md">
              <SelectValue />
            </SelectTrigger>
            <SelectContent position="popper">
              <SelectItem value={ALL_ZONES}>All categories</SelectItem>
              {zoneOptions.map(
                ({ set, names }) =>
                  names.length > 0 && (
                    <SelectGroup key={set.id}>
                      <SelectLabel>{set.name}</SelectLabel>
                      {names.map((name) => (
                        <SelectItem key={name} value={zoneValue({ fieldId: set.id, name })}>
                          {name}
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  ),
              )}
            </SelectContent>
          </Select>
        </FieldPanelRow>
      )}
      <FieldPanelRow title="Show" className={FILTER_ROW}>
        <div
          className="flex min-h-6 items-center justify-between gap-2"
          title="Leave out conditions with no objects in these pages and this category"
        >
          <span className="truncate">Only used here</span>
          <Switch
            aria-label="Only used here"
            checked={onlyUsed}
            onCheckedChange={(checked) => onChange({ onlyUsed: checked })}
          />
        </div>
      </FieldPanelRow>
    </FiltersButton>
  )
}
