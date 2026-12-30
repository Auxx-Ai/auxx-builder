/**
 * The Sheets section's header (first the rail's Sheets grid's filter bar): a search over number and
 * title, the discipline chips present in the register, Drawings / Specs, the issue, the revision
 * state, the count ("11 of 312 sheets") and, when a request limited the scroll to some sheets, a
 * chip that clears it. Every change is the project tab's one filter
 * (`ProjectSheetTab.setSectionFilter`): the list and the scroll follow it together. It is the
 * section's pinned toolbar (`SectionRow`'s `toolbar`): one strip of the search and the kind, issue
 * and revision pickers as segments, then the discipline chips, all above the rows' scroll, with
 * Clear at the strip's end while a filter is on. The count is the section's secondary, beside its
 * title.
 *
 * The issue filter is a searchable list, newest issue first, one row per issue counting "changed /
 * sheets" ("1 / 10", or "Comparing k/n" while the issue's Compares run). Under it, **Changes only**
 * (a switch: the whole row toggles it and the list stays open) narrows the issue picked to the
 * sheets it changed ("<issue> · changed"); it is kept while another issue is picked, and off for an
 * issue that changed nothing. Under that, **Show as issued**: the issue picked sets the tab to the
 * set as that issue left it, read-only, instead of filtering the current set by it; the segment
 * reads "100CD · as issued", the list offers every issue of the project (with its date), and
 * Changes only narrows that set to the sheets the issue changed. Kept while another issue is
 * picked, as Changes only. Then **Mark all seen** (the New marks of the issue picked, else of every
 * issue). Nothing in it asks the user to review anything (SR4).
 *
 * Hidden sheets: with Show hidden sheets on, a chip "9 hidden ×" after the pickers (as the
 * request's "Some ×"): its body lists the hidden sheets only (pressed while it does), × turns Show
 * hidden sheets off. An issue's row adds "· n hidden" when some of its changed sheets are hidden;
 * the section's count adds "· n hidden" (`sheetCountText`).
 *
 * The Collections dropdown is the last of the chip row, which it keeps on the page in a set without
 * disciplines.
 */
import { CheckCheck, ChevronDown, EyeOff, X } from 'lucide-react'
import { useState } from 'react'
import { Button } from '../../../ui/components/button'
import {
  Command,
  CommandDetailItem,
  CommandEmpty,
  COMMAND_FOOTER_CLASS,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
} from '../../../ui/components/command'
import { Switch } from '../../../ui/components/switch'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from '../../../ui/components/dropdown-menu'
import { Popover, PopoverContent, PopoverTrigger } from '../../../ui/components/popover'
import { SectionToolbar, SectionToolbarSearch } from '../../../ui/components/section-toolbar'
import { cn } from '../../../ui/lib/utils'
import { CollectionsMenu } from './collections-menu'
import { hiddenChangedCount, type SectionMarks } from './marks'
import {
  EMPTY_SHEETS_GRID_FILTER,
  filterIssue,
  type HiddenSheetsShow,
  hasRequestLimits,
  isFiltered,
  type SheetsGridFacets,
  type SheetsGridFilter,
  type SheetsGridKind,
  type SheetsGridRevisionState,
  toggledDiscipline,
  withIssue,
  withoutRequestLimits,
} from './model'
import type { SheetsSectionState } from './use-sheets-section'

/** The issue list's value for Any issue (no issue id is empty). */
const ANY_ISSUE = 'any-issue'

const KIND_LABELS: Readonly<Record<SheetsGridKind, string>> = {
  all: 'Drawings and specs',
  drawings: 'Drawings',
  specs: 'Specs',
}

const REVISION_LABELS: Readonly<Record<SheetsGridRevisionState, string>> = {
  all: 'Any revision',
  revised: 'Revised',
  original: 'Not revised',
}

/** A picker's segment in the strip: its name while it filters nothing (`Kind`, `Issue`, `Rev`). */
const SEGMENT_BUTTON = 'max-w-28 gap-1 font-normal'

/** The user's hidden sheets as the header shows them. */
export interface SheetsHeaderHidden {
  /** The hidden sheet ids (the issue picker's "· n hidden"). */
  ids: ReadonlySet<string>
  /** How many of the register's sheets are hidden. */
  count: number
  show: HiddenSheetsShow
  onShow(show: HiddenSheetsShow): void
}

export function SheetsSectionHeader({
  filter,
  facets,
  onFilter,
  marks,
  newCount,
  onMarkAllSeen,
  hidden,
  section,
}: {
  filter: SheetsGridFilter
  facets: SheetsGridFacets
  onFilter: (next: SheetsGridFilter) => void
  /** The bulletin marks; absent: no marks. */
  marks?: SectionMarks
  /** Sheets with the New mark of an issue, or of any (null). */
  newCount?: (issueId: string | null) => number
  onMarkAllSeen?: (issueId: string | null) => void
  /** The user's hidden sheets; absent: none. */
  hidden?: SheetsHeaderHidden
  /** The section, for the Collections dropdown; absent: no dropdown. */
  section?: SheetsSectionState | undefined
}) {
  const picked = filterIssue(filter)
  const pickedName = picked
    ? (facets.issues.find((issue) => issue.id === picked.id)?.name ??
      facets.allIssues.find((issue) => issue.id === picked.id)?.name ??
      [...(marks?.changes.values() ?? [])].find((change) => change.issue.id === picked.id)?.issue
        .name ??
      'Issue')
    : null
  const issueName = pickedName
    ? [pickedName, picked?.asIssued && 'as issued', picked?.changed && 'changed']
        .filter(Boolean)
        .join(' · ')
    : 'Any issue'
  const comparing = picked ? (marks?.issue(picked.id).comparing ?? null) : null
  const unseen = newCount?.(picked?.id ?? null) ?? 0
  const [issueOpen, setIssueOpen] = useState(false)
  // Changes only: kept while another issue is picked (see the file comment).
  const [changesOnly, setChangesOnly] = useState(!!picked?.changed)
  const changesOf = (issueId: string) => {
    const issueMarks = marks?.issue(issueId)
    return issueMarks && (issueMarks.changedSheetIds.length > 0 || issueMarks.comparing)
      ? issueMarks.changedSheetIds
      : null
  }
  // Show as issued (IS1): the picked issue's own setting while one is picked, else the switch's.
  const [asIssuedPick, setAsIssuedPick] = useState(!!picked?.asIssued)
  const asIssued = picked ? picked.asIssued : asIssuedPick
  const applyIssue = (issueId: string | null, only: boolean, issued = asIssued) => {
    const changed = issueId && only ? changesOf(issueId) : null
    onFilter(withIssue(filter, issueId, changed ?? undefined, issued))
  }
  const pickIssue = (issueId: string | null) => {
    setIssueOpen(false)
    applyIssue(issueId, changesOnly)
  }
  const toggleChangesOnly = () => {
    setChangesOnly(!changesOnly)
    if (picked) applyIssue(picked.id, !changesOnly)
  }
  const toggleAsIssued = () => {
    setAsIssuedPick(!asIssued)
    if (picked) applyIssue(picked.id, changesOnly, !asIssued)
  }
  // As issued, any issue of the project can be picked (one whose sheets are all superseded too).
  const issueRows = asIssued
    ? facets.allIssues.map((issue) => ({
        ...issue,
        count: facets.issues.find((entry) => entry.id === issue.id)?.count ?? 0,
      }))
    : facets.issues.map((issue) => ({ ...issue, date: null as string | null }))
  // Off for an issue that changed nothing (Issue 1, a reissue): nothing to narrow to.
  const changesOnlyOff = !!picked && !changesOf(picked.id)
  return (
    <div className="flex flex-col" data-sheets-filters>
      <SectionToolbar>
        <SectionToolbarSearch
          aria-label="Search sheets by number or title"
          placeholder="Search number or title"
          data-testid="project-sheets-search"
          value={filter.query}
          onChange={(event) => onFilter({ ...filter, query: event.target.value })}
          // The list's keys (select all, arrows) stay out of the field.
          onKeyDown={(event) => event.stopPropagation()}
        />
        {facets.specs > 0 && facets.drawings > 0 && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="ghost"
                size="xs"
                aria-label={`Drawings or specs: ${KIND_LABELS[filter.kind]}`}
                className={SEGMENT_BUTTON}
              >
                <span className="truncate">
                  {filter.kind === 'all' ? 'Kind' : KIND_LABELS[filter.kind]}
                </span>
                <ChevronDown />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuRadioGroup
                value={filter.kind}
                onValueChange={(kind) =>
                  onFilter({
                    ...filter,
                    kind: kind === 'drawings' || kind === 'specs' ? kind : 'all',
                  })
                }
              >
                {(['all', 'drawings', 'specs'] as const).map((value) => (
                  <DropdownMenuRadioItem key={value} value={value}>
                    {KIND_LABELS[value]}
                  </DropdownMenuRadioItem>
                ))}
              </DropdownMenuRadioGroup>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
        {(facets.issues.length > 0 || facets.allIssues.length > 0) && (
          <Popover open={issueOpen} onOpenChange={setIssueOpen}>
            <PopoverTrigger asChild>
              <Button
                variant="ghost"
                size="xs"
                role="combobox"
                aria-expanded={issueOpen}
                className={SEGMENT_BUTTON}
                data-testid="project-sheets-issue"
                {...(picked?.asIssued && { 'data-sheets-as-issued': picked.id })}
              >
                <span className="truncate">{picked ? issueName : 'Issue'}</span>
                {comparing && (
                  <span className="text-muted-foreground tabular-nums" data-sheets-comparing>
                    {comparing}
                  </span>
                )}
                <ChevronDown />
              </Button>
            </PopoverTrigger>
            <PopoverContent align="end" className="w-72 p-0">
              <Command defaultValue={picked?.id ?? ANY_ISSUE}>
                <CommandInput aria-label="Search issues" placeholder="Search issues…" />
                <CommandList>
                  <CommandEmpty>No issues found</CommandEmpty>
                  <CommandGroup>
                    <CommandDetailItem
                      value={ANY_ISSUE}
                      keywords={['Any issue']}
                      title="Any issue"
                      selected={!picked}
                      selectionMode="check"
                      onSelect={() => pickIssue(null)}
                    />
                  </CommandGroup>
                  <CommandSeparator />
                  <CommandGroup>
                    {issueRows.map((issue) => {
                      const issueMarks = marks?.issue(issue.id)
                      const changed = changesOf(issue.id)
                      const changedHidden =
                        changed && issueMarks && hidden
                          ? hiddenChangedCount(issueMarks, hidden.ids)
                          : 0
                      return (
                        <CommandDetailItem
                          key={issue.id}
                          value={issue.id}
                          keywords={[issue.name]}
                          data-sheets-issue-changed={changed ? issue.name : undefined}
                          title={issue.name}
                          trailing={
                            <span className="text-xs text-muted-foreground tabular-nums">
                              {issue.date && <span className="pr-1">{issue.date}</span>}
                              {issueMarks?.comparing
                                ? `${issueMarks.comparing} · `
                                : changed
                                  ? `${changed.length} / `
                                  : ''}
                              {issue.count}
                              {changedHidden > 0 && (
                                <span data-sheets-issue-hidden={changedHidden}>
                                  {` · ${changedHidden} hidden`}
                                </span>
                              )}
                            </span>
                          }
                          selected={picked?.id === issue.id}
                          selectionMode="check"
                          onSelect={() => pickIssue(issue.id)}
                        />
                      )
                    })}
                  </CommandGroup>
                </CommandList>
                <CommandGroup forceMount className={COMMAND_FOOTER_CLASS}>
                  <CommandItem
                    forceMount
                    value="changes-only"
                    disabled={changesOnlyOff}
                    aria-checked={changesOnly}
                    data-sheets-changes-only={changesOnly ? 'on' : 'off'}
                    // The whole row toggles the switch; the list stays open.
                    onSelect={toggleChangesOnly}
                  >
                    <span className="flex-1">Changes only</span>
                    <Switch
                      checked={changesOnly && !changesOnlyOff}
                      tabIndex={-1}
                      aria-hidden
                      className="pointer-events-none"
                    />
                  </CommandItem>
                  <CommandItem
                    forceMount
                    value="show-as-issued"
                    aria-checked={asIssued}
                    data-sheets-show-as-issued={asIssued ? 'on' : 'off'}
                    // The whole row toggles the switch; the list stays open (as Changes only).
                    onSelect={toggleAsIssued}
                  >
                    <span className="flex-1">Show as issued</span>
                    <Switch
                      checked={asIssued}
                      tabIndex={-1}
                      aria-hidden
                      className="pointer-events-none"
                    />
                  </CommandItem>
                  {onMarkAllSeen && (
                    <CommandItem
                      forceMount
                      value="mark-all-seen"
                      disabled={!unseen}
                      data-sheets-mark-seen
                      onSelect={() => {
                        setIssueOpen(false)
                        onMarkAllSeen(picked?.id ?? null)
                      }}
                    >
                      <CheckCheck />
                      <span className="flex-1">
                        {pickedName ? `Mark all seen in ${pickedName}` : 'Mark all seen'}
                      </span>
                      {unseen > 0 && (
                        <span className="pl-3 text-muted-foreground tabular-nums">{unseen}</span>
                      )}
                    </CommandItem>
                  )}
                </CommandGroup>
              </Command>
            </PopoverContent>
          </Popover>
        )}
        {facets.revised > 0 && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="ghost"
                size="xs"
                aria-label={`Revision: ${REVISION_LABELS[filter.revision]}`}
                className={SEGMENT_BUTTON}
                data-testid="project-sheets-revision"
              >
                <span className="truncate">
                  {filter.revision === 'all' ? 'Rev' : REVISION_LABELS[filter.revision]}
                </span>
                <ChevronDown />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuRadioGroup
                value={filter.revision}
                onValueChange={(value) =>
                  onFilter({
                    ...filter,
                    revision: value === 'revised' || value === 'original' ? value : 'all',
                  })
                }
              >
                {(['all', 'revised', 'original'] as const).map((value) => (
                  <DropdownMenuRadioItem key={value} value={value}>
                    {REVISION_LABELS[value]}
                  </DropdownMenuRadioItem>
                ))}
              </DropdownMenuRadioGroup>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
        {hasRequestLimits(filter) && (
          // A request (a link, the Drawing register) limited the scroll to some sheets.
          <Button
            variant="ghost"
            size="xs"
            className={SEGMENT_BUTTON}
            title="Some sheets: show every sheet the other filters allow"
            data-sheets-limited
            onClick={() => onFilter(withoutRequestLimits(filter))}
          >
            Some
            <X />
          </Button>
        )}
        {hidden && hidden.show !== 'off' && hidden.count > 0 && (
          // Show hidden sheets is on: the body lists them only, × turns it off (HS7).
          <span className="flex shrink-0 items-center" data-sheets-hidden-chip={hidden.show}>
            <Button
              variant="ghost"
              size="xs"
              aria-pressed={hidden.show === 'only'}
              className={cn(
                'gap-1 rounded-r-none pr-1 font-normal',
                hidden.show === 'only' && 'bg-info/10 text-foreground',
              )}
              title={
                hidden.show === 'only'
                  ? 'Hidden sheets only: show every sheet again, hidden ones faded'
                  : 'Show only the hidden sheets'
              }
              onClick={() => hidden.onShow(hidden.show === 'only' ? 'shown' : 'only')}
            >
              <EyeOff />
              {hidden.count} hidden
            </Button>
            <Button
              variant="ghost"
              size="xs"
              className="rounded-l-none px-1"
              aria-label="Leave hidden sheets out again"
              title="Leave hidden sheets out again"
              onClick={() => hidden.onShow('off')}
            >
              <X />
            </Button>
          </span>
        )}
        {isFiltered(filter) && (
          // Every filter off at once (never unhides, HS8); the count is the section's secondary.
          <Button
            variant="ghost"
            size="xs"
            className="ml-auto font-normal"
            data-sheets-clear
            onClick={() => onFilter(EMPTY_SHEETS_GRID_FILTER)}
          >
            Clear
          </Button>
        )}
      </SectionToolbar>
      {(facets.disciplines.length > 0 || section) && (
        <div className="flex flex-wrap gap-1 border-b border-border px-3 py-1.5">
          <div className="contents" role="group" aria-label="Disciplines">
            {facets.disciplines.map((discipline) => {
              const on = filter.disciplines.includes(discipline.key)
              return (
                <button
                  key={discipline.key}
                  type="button"
                  aria-pressed={on}
                  title={`${discipline.label}: ${discipline.count}`}
                  data-sheets-discipline={discipline.key}
                  className={cn(
                    'min-w-7 rounded-md border border-border px-1.5 py-0.5 text-[11px] font-medium tabular-nums hover:bg-accent',
                    on && 'border-info bg-info/10 text-foreground',
                  )}
                  onClick={() => onFilter(toggledDiscipline(filter, discipline.key))}
                >
                  {discipline.code}
                </button>
              )
            })}
          </div>
          {section && <CollectionsMenu section={section} hook="data-sheets-collections" />}
        </div>
      )}
    </div>
  )
}
