/**
 * The Categories section's Filter button, the Takeoff section's card
 * (`conditions-filters.tsx`): Pages chooses what the counts read, Set lists one set, Show leaves
 * the values used in those pages or only what is unsorted. What is on stays in the line under the
 * toolbar (`categoryFiltersNote`): page counts never read as the whole PDF's.
 *
 * `PageScopeFilterRow` and `PageScopeFiltersButton` are its Pages row and a card of only that row,
 * for a section with no other filter (the Zones section).
 */
import { PressedButtons } from '../../ui/components/pressed-buttons'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../../ui/components/select'
import { FieldPanelRow } from '../../ui/field-panel'
import { FILTER_ROW, FiltersButton, PAGE_SCOPES, type TakeoffPageScope } from './conditions-filters'

/** All; the values with objects in the pages; the (No value) rows with objects in the pages. */
export type CategoryShow = 'all' | 'used' | 'unsorted'

/** The Categories section's filters: view state per tab, not saved. */
export interface CategoryFilters {
  /** The pages the rows' counts read. */
  scope: TakeoffPageScope
  /** The one set listed, or null for every set. */
  setId: string | null
  show: CategoryShow
}

export const NO_CATEGORY_FILTERS: CategoryFilters = { scope: 'all', setId: null, show: 'all' }

const SHOW = [
  { value: 'all', label: 'All' },
  { value: 'used', label: 'Used here' },
  { value: 'unsorted', label: 'Unsorted' },
] as const
const SHOW_NOTE = { all: '', used: 'Used here', unsorted: 'Unsorted' }
const ALL_SETS = 'all-sets'

/** The scope's labels for a section that speaks of sheets (the Zones section). */
export const SHEET_SCOPES = [
  { value: 'page', label: 'This sheet' },
  { value: 'all', label: 'All sheets' },
] as const

/** What is on, for the line under the toolbar: empty with every filter off. */
export function categoryFiltersNote({
  scope,
  setName,
  show,
}: {
  scope: TakeoffPageScope
  setName: string | undefined
  show: CategoryShow
}): string {
  return [scope === 'page' && 'This page', setName, SHOW_NOTE[show]].filter(Boolean).join(' · ')
}

/** The line under a section's toolbar saying what is on; nothing with `note` empty. */
export function FiltersNote({
  note,
  data,
}: {
  note: string
  /** The line's `data-` attributes. */
  data?: { [key: `data-${string}`]: string }
}) {
  if (!note) return null
  return (
    <div
      className="truncate border-b border-border px-3 py-0.5 text-xs text-muted-foreground"
      {...data}
    >
      {note}
    </div>
  )
}

/** The This page / All pages row of a Filter card: what a section's counts read. */
export function PageScopeFilterRow({
  scope,
  onChange,
  title = 'Pages',
  options = PAGE_SCOPES,
}: {
  scope: TakeoffPageScope
  onChange: (scope: TakeoffPageScope) => void
  /** The row's title; default Pages. */
  title?: string
  /** The two scopes' labels; default This page and All pages (`SHEET_SCOPES` for sheets). */
  options?: readonly { value: TakeoffPageScope; label: string }[]
}) {
  return (
    <FieldPanelRow title={title} className={FILTER_ROW}>
      <PressedButtons
        label="Counts of"
        options={options}
        value={scope}
        onValueChange={onChange}
        className="gap-0.5 text-[11px]"
      />
    </FieldPanelRow>
  )
}

/** The Filter button of a section offering only the scope; Clear goes back to all. */
export function PageScopeFiltersButton({
  scope,
  onChange,
  title,
  options,
  triggerData,
}: {
  scope: TakeoffPageScope
  onChange: (scope: TakeoffPageScope) => void
  /** As `PageScopeFilterRow`'s. */
  title?: string
  /** As `PageScopeFilterRow`'s. */
  options?: readonly { value: TakeoffPageScope; label: string }[]
  /** The button's `data-` attributes. */
  triggerData: { [key: `data-${string}`]: boolean }
}) {
  return (
    <FiltersButton
      active={scope === 'page' ? 1 : 0}
      onClear={() => onChange('all')}
      triggerData={triggerData}
    >
      <PageScopeFilterRow scope={scope} onChange={onChange} title={title} options={options} />
    </FiltersButton>
  )
}

export function CategoryFiltersButton({
  filters,
  sets,
  onChange,
}: {
  filters: CategoryFilters
  /** The category sets; one alone offers no Set. */
  sets: readonly { id: string; name: string }[]
  onChange: (patch: Partial<CategoryFilters>) => void
}) {
  const { scope, setId, show } = filters
  const active = [scope === 'page', !!setId, show !== 'all'].filter(Boolean).length
  return (
    <FiltersButton
      active={active}
      onClear={() => onChange(NO_CATEGORY_FILTERS)}
      triggerData={{ 'data-category-filter': true }}
    >
      <PageScopeFilterRow scope={scope} onChange={(next) => onChange({ scope: next })} />
      {sets.length > 1 && (
        <FieldPanelRow title="Set" className={FILTER_ROW}>
          <Select
            value={setId ?? ALL_SETS}
            onValueChange={(value) => onChange({ setId: value === ALL_SETS ? null : value })}
          >
            <SelectTrigger size="xs" aria-label="Set" className="w-full min-w-0 rounded-md">
              <SelectValue />
            </SelectTrigger>
            <SelectContent position="popper">
              <SelectItem value={ALL_SETS}>All sets</SelectItem>
              {sets.map((set) => (
                <SelectItem key={set.id} value={set.id}>
                  {set.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </FieldPanelRow>
      )}
      <FieldPanelRow title="Show" className={FILTER_ROW}>
        <PressedButtons
          label="Show"
          options={SHOW}
          value={show}
          onValueChange={(next) => onChange({ show: next })}
          className="gap-0.5 text-[11px]"
        />
      </FieldPanelRow>
    </FiltersButton>
  )
}
