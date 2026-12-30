/**
 * The Visual Search section of the sidebar: the template's picture and the options (scope, Any
 * size, Same rotation, the Elevations switch), then the results: totals per band with Review and
 * Count as, the tree Sheet › hits (a thumbnail, the band, the score and the mark per hit, a switch
 * for in or out), and the collapsed groups **Not counted** (by reason, each can be included) and
 * **Similar, not the same** (with **Search these too**). Long lists render only their rows in view.
 */
import type { ReactNode } from 'react'
import { PDF_VISUAL_SEARCH_CHORD } from '../tool'
import { PDF_VISUAL_SEARCH } from '../../../config/pdf-policy'
import { Plus, Search, Square, Trash2 } from 'lucide-react'
import { SidebarIcon } from '../../../ui/icons/sidebar-icon'
import { useMemo, useState } from 'react'
import { Button } from '../../../ui/components/button'
import { Input } from '../../../ui/components/input'
import { DropdownMenuItem } from '../../../ui/components/dropdown-menu'
import { IconButton } from '../../../ui/components/icon-button'
import { PressedButtons } from '../../../ui/components/pressed-buttons'
import { Switch } from '../../../ui/components/switch'
import { TreeRow } from '../../../ui/components/tree-row'
import { useExpandScope } from '../../../ui/lib/expand/scope'
import { TreeRowList } from '../../../ui/components/tree-row-list'
import { Count } from '../../panel/count'
import { SectionRow } from '../../panel/section-row'
import { usePdfSidebarSectionOpen } from '../../panel/sidebar-sections'
import type { VisualBand, VisualHit, VisualSearchScope } from '../model'
import {
  excludedGroups,
  hitIncluded,
  markTotals,
  sheetRows,
  similarSummaries,
  visualTotals,
} from '../results-model'
import {
  elevationsCounted,
  useVisualSearchState,
  type VisualSearchStore,
  withElevations,
} from '../results-store'
import { normalizeTag, tagLiteralsOf } from '../tags'
import {
  hitPictureText,
  posedTemplateSegments,
  SegmentsPicture,
  templatePictureText,
} from './symbol-picture'

/** The tool's chord as the section shows it (one place: `PDF_VISUAL_SEARCH_CHORD`). */
const CHORD = PDF_VISUAL_SEARCH_CHORD.toUpperCase()

const BAND_LABEL: Record<VisualBand, string> = {
  exact: 'Exact',
  strong: 'Strong',
  review: 'Review',
}

type ScopeChoice = 'page' | 'document' | 'set'
const SCOPES: readonly { value: ScopeChoice; label: string }[] = [
  { value: 'page', label: 'This page' },
  { value: 'document', label: 'This PDF' },
  { value: 'set', label: 'Set' },
]
const scopeChoice = (scope: VisualSearchScope): ScopeChoice =>
  scope.kind === 'pages' ? 'document' : scope.kind

const hitsText = (n: number) => (n === 1 ? '1 hit' : `${n} hits`)
const sheetsText = (n: number) => (n === 1 ? '1 sheet' : `${n} sheets`)

function BandDot({ color }: { color: string }) {
  return (
    <span
      aria-hidden="true"
      className="inline-block size-2.5 shrink-0 rounded-full"
      style={{ background: color }}
    />
  )
}

export interface VisualSearchSectionProps {
  store: VisualSearchStore
  /** "A-101", the page's label; for a page of another PDF its file and page. */
  sheetLabel(documentId: string, pageIndex: number): string
  /** Starts the Visual Search tool (a new template). */
  onNewSearch(): void
  /** Removes the box: no template, no results (Clear Visual Search, Remove box). */
  onClear(): void
  /** Runs the search with the template and options of the store. */
  onRun(): void
  onCancel(): void
  /** Brings a hit into view (the store's current hit is set by the section). */
  onShowHit(hit: VisualHit): void
  onReview(): void
  onCountAs(): void
  /** Search these too (P9): a search from a Similar group's most common member. */
  onSearchThese(hit: VisualHit): void
  /** Below the results: the saved searches. */
  children?: ReactNode
}

export function VisualSearchSection(props: VisualSearchSectionProps) {
  const { store } = props
  const state = useVisualSearchState(store)
  const [open, setOpen] = usePdfSidebarSectionOpen('visualSearch')
  const [toggled, setToggled] = useState<ReadonlySet<string>>(new Set())
  const totals = useMemo(
    () => visualTotals(state.pages, state.decisions),
    [state.pages, state.decisions],
  )
  const sheets = useMemo(
    () => sheetRows(state.pages, state.decisions),
    [state.pages, state.decisions],
  )
  const excluded = useMemo(() => excludedGroups(state.pages), [state.pages])
  const similar = useMemo(() => similarSummaries(state.pages), [state.pages])
  // Every tag found, the Only switch's left out too, so a click can add one to it.
  const marks = useMemo(
    () =>
      markTotals(
        sheetRows(state.found, state.decisions).flatMap((row) => row.hits),
        state.decisions,
      ),
    [state.found, state.decisions],
  )
  const only = tagLiteralsOf(state.options.tagLiteral)
  const setOnly = (tags: readonly string[]) =>
    store.setOptions({ ...state.options, tagLiteral: tags.length ? tags.join(', ') : undefined })
  const template = state.template
  const found = totals.bands.exact + totals.bands.strong + totals.bands.review
  const running = state.phase === 'running'
  const hasResults = state.phase === 'running' || state.phase === 'done'
  // A sheet row is open unless toggled when there are few sheets; the two groups below are closed
  // unless toggled.
  const openIn = (keys: ReadonlySet<string>, key: string) =>
    isGroupKey(key) ? keys.has(key) : sheets.length <= 3 !== keys.has(key)
  const defaultOpen = (key: string) => openIn(toggled, key)
  const toggle = (key: string) =>
    setToggled((keys) => {
      const next = new Set(keys)
      if (!next.delete(key)) next.add(key)
      return next
    })
  // The expand and collapse keys: the sheets, Not counted and Similar, not the same.
  const expandScope = useExpandScope({
    nodes: () => [
      ...(hasResults
        ? sheets.map((row) => ({
            id: row.key,
            parentId: null,
            hasChildren: row.hits.length > 0,
            open: defaultOpen(row.key),
          }))
        : []),
      ...(excluded.length > 0
        ? [
            {
              id: 'not-counted',
              parentId: null,
              hasChildren: true,
              open: toggled.has('not-counted'),
            },
          ]
        : []),
      ...(similar.length > 0
        ? [{ id: 'similar', parentId: null, hasChildren: true, open: toggled.has('similar') }]
        : []),
    ],
    apply: (change) =>
      setToggled((keys) => {
        const next = new Set(keys)
        const flip = (key: string) => (next.delete(key) ? next : next.add(key))
        for (const key of change.open) if (!openIn(keys, key)) flip(key)
        for (const key of change.close) if (openIn(keys, key)) flip(key)
        return next
      }),
  })
  const show = (hit: VisualHit) => {
    store.setCurrent(hit.id)
    props.onShowHit(hit)
  }
  const thumbnailOf = (hit: VisualHit) =>
    state.thumbnails.get(hit.id) ?? (template ? posedTemplateSegments(template, hit) : [])
  const thumbPx = PDF_VISUAL_SEARCH.ui.thumbnailPx - 6
  const look = PDF_VISUAL_SEARCH.ui

  const hitRow = (hit: VisualHit, depth: number) => {
    const included = hitIncluded(hit, state.decisions)
    const counted = state.counted.has(hit.id)
    const label = hit.excluded ? 'Not counted' : BAND_LABEL[hit.band]
    const score = `${Math.round(hit.score * 100)}%`
    return (
      <TreeRow
        compact
        depth={depth}
        active={hit.id === state.currentHitId}
        icon={
          <span className="flex items-center gap-1.5">
            <BandDot color={hit.excluded ? look.notCountedColor : look.bandColors[hit.band]} />
            <SegmentsPicture
              segments={thumbnailOf(hit)}
              sizePx={thumbPx}
              label=""
              text={hitPictureText(template, hit)}
            />
          </span>
        }
        label={hit.mark ? `${label} · ${hit.mark}` : label}
        secondary={counted ? 'Counted' : score}
        ariaLabel={`${label}${hit.mark ? `, ${hit.mark}` : ''}, score ${score}${included ? '' : ', out'}`}
        onRowClick={() => show(hit)}
        endActions={
          <Switch
            size="xs"
            checked={included}
            aria-label={included ? 'Leave out' : 'Count it'}
            title={included ? 'In: click to leave it out' : 'Out: click to count it'}
            onCheckedChange={(on) => store.decide([hit.id], on ? 'in' : 'out')}
          />
        }
      />
    )
  }

  return (
    <div data-testid="pdf-visual-search">
      <SectionRow
        sectionId="visualSearch"
        label="Visual Search"
        icon={<SidebarIcon id="visual-search" />}
        open={open}
        onToggle={() => setOpen(!open)}
        secondary={
          running ? (
            `${state.progress.done} / ${state.progress.total}`
          ) : hasResults ? (
            <Count value={totals.included} title={`${hitsText(totals.included)} to count`} />
          ) : undefined
        }
        actions={
          <IconButton
            variant="ghost"
            size="icon-xs"
            label="New Visual Search"
            shortcut={CHORD}
            onClick={props.onNewSearch}
          >
            <Plus />
          </IconButton>
        }
        menu={
          <DropdownMenuItem
            variant="destructive"
            disabled={state.phase === 'idle'}
            onSelect={props.onClear}
          >
            <Trash2 />
            Clear Visual Search
          </DropdownMenuItem>
        }
      >
        {template && (
          <div className="flex flex-col gap-2 px-3 py-2 text-xs">
            <div className="flex items-start gap-3">
              <SegmentsPicture
                segments={template.segments}
                sizePx={look.templatePicturePx}
                label={only.length ? `Template, only ${only.join(', ')}` : 'Template'}
                text={templatePictureText(template, state.options)}
              />
              <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                <PressedButtons
                  label="Search in"
                  options={SCOPES}
                  value={scopeChoice(state.options.scope)}
                  onValueChange={(value) =>
                    store.setOptions({ ...state.options, scope: { kind: value } })
                  }
                />
                <div className="flex flex-col gap-0.5">
                  <OptionSwitch
                    label="Any size"
                    title="Match symbols drawn larger or smaller too"
                    checked={state.options.anySize}
                    onChange={(anySize) => store.setOptions({ ...state.options, anySize })}
                  />
                  <OptionSwitch
                    label="Same rotation"
                    title="Only symbols turned as the one boxed"
                    checked={state.options.sameRotation}
                    onChange={(sameRotation) =>
                      store.setOptions({ ...state.options, sameRotation })
                    }
                  />
                  <OptionSwitch
                    label="Elevations"
                    title="Count hits in elevations too (plans and RCPs always count)"
                    checked={elevationsCounted(state.options)}
                    onChange={(on) => store.setOptions(withElevations(state.options, on))}
                  />
                  {template.tag && (
                    <OnlyTag
                      key={template.tag.literal}
                      literal={template.tag.literal}
                      value={only}
                      onChange={setOnly}
                    />
                  )}
                </div>
              </div>
            </div>
            <div className="flex items-center gap-2">
              {running ? (
                <Button variant="outline" size="xs" onClick={props.onCancel}>
                  <Square /> Cancel
                </Button>
              ) : (
                <Button variant="outline" size="xs" onClick={props.onRun}>
                  <Search /> {hasResults ? 'Search again' : 'Search'}
                </Button>
              )}
              {!running && (
                <Button
                  variant="ghost"
                  size="xs"
                  title="Remove the box and its results (Delete while the tool runs)"
                  onClick={props.onClear}
                >
                  <Trash2 /> Remove box
                </Button>
              )}
              {running && (
                <span className="text-muted-foreground tabular-nums">
                  Searching {state.progress.done} of {sheetsText(state.progress.total)}…
                </span>
              )}
            </div>
          </div>
        )}
        {hasResults && (
          <div
            className="flex flex-col gap-1 border-t px-3 py-2 text-xs"
            data-testid="pdf-visual-search-totals"
          >
            <span className="text-sm font-medium">
              {found} found on {sheetsText(sheets.length)}
            </span>
            <span className="flex flex-wrap items-center gap-x-3 gap-y-1 tabular-nums">
              {(['exact', 'strong', 'review'] as const).map((band) => (
                <span key={band} className="flex items-center gap-1">
                  <BandDot color={look.bandColors[band]} />
                  {totals.bands[band]} {band === 'review' ? 'to review' : BAND_LABEL[band]}
                </span>
              ))}
            </span>
            {marks.some((entry) => entry.mark) && (
              <span className="flex flex-wrap gap-1 text-muted-foreground">
                {marks
                  .filter((entry) => entry.mark)
                  .slice(0, 8)
                  .map((entry) => {
                    const pressed = only.some(
                      (tag) => tag.toLocaleLowerCase() === entry.mark.toLocaleLowerCase(),
                    )
                    return (
                      <button
                        key={entry.mark}
                        type="button"
                        aria-pressed={pressed}
                        title={
                          pressed
                            ? `Count ${entry.mark} no more`
                            : `Count only ${only.length ? `${only.join(', ')} and ` : ''}${entry.mark}`
                        }
                        className={`rounded-sm px-1 tabular-nums hover:bg-muted ${pressed ? 'bg-muted font-medium text-foreground' : ''}`}
                        onClick={() =>
                          setOnly(
                            pressed
                              ? only.filter(
                                  (tag) =>
                                    tag.toLocaleLowerCase() !== entry.mark.toLocaleLowerCase(),
                                )
                              : [...only, entry.mark],
                          )
                        }
                      >
                        {entry.mark} {entry.count}
                      </button>
                    )
                  })}
              </span>
            )}
            {totals.notSearched > 0 && (
              <span className="text-muted-foreground">
                Not searched (too dense or no lines): {sheetsText(totals.notSearched)}
              </span>
            )}
            <div className="mt-1 flex items-center gap-2">
              <Button
                variant="outline"
                size="xs"
                disabled={!totals.bands.review}
                onClick={props.onReview}
              >
                Review {totals.toReview || totals.bands.review}
              </Button>
              <Button
                variant="outline"
                size="xs"
                disabled={!totals.included || running}
                onClick={props.onCountAs}
              >
                Count as…
              </Button>
              <span className="ml-auto text-muted-foreground tabular-nums">
                {totals.included} in
              </span>
            </div>
          </div>
        )}
        <div className="contents" {...expandScope}>
          {hasResults && (
            <TreeRowList
              items={sheets}
              getKey={(row) => row.key}
              renderRow={(row) => (
                <TreeRow
                  compact
                  label={props.sheetLabel(row.documentId, row.pageIndex)}
                  secondary={
                    <Count
                      value={row.included}
                      title={`${hitsText(row.included)} in of ${row.hits.length}`}
                    />
                  }
                  expandable
                  expandId={row.hits.length > 0 ? row.key : undefined}
                  isOpen={defaultOpen(row.key)}
                  onToggleOpen={() => toggle(row.key)}
                >
                  <TreeRowList
                    items={row.hits}
                    getKey={(hit) => hit.id}
                    virtualize={{ rowHeightPx: look.rowHeightPx }}
                    renderRow={(hit) => hitRow(hit, 1)}
                  />
                </TreeRow>
              )}
            />
          )}
          {excluded.length > 0 && (
            <TreeRow
              compact
              label="Not counted"
              secondary={
                <Count
                  value={totals.notCounted}
                  title={`${hitsText(totals.notCounted)} not counted`}
                />
              }
              expandable
              expandId="not-counted"
              isOpen={toggled.has('not-counted')}
              onToggleOpen={() => toggle('not-counted')}
            >
              {excluded.map((group) => {
                const allIn = group.hits.every((hit) => hitIncluded(hit, state.decisions))
                return (
                  <TreeRow
                    key={group.reason}
                    compact
                    depth={1}
                    label={group.label}
                    icon={<BandDot color={look.notCountedColor} />}
                    onRowClick={() => show(group.hits[0])}
                    endActions={
                      <Button
                        variant="ghost"
                        size="xs"
                        onClick={() =>
                          store.decide(
                            group.hits.map((hit) => hit.id),
                            allIn ? null : 'in',
                          )
                        }
                      >
                        {allIn ? 'Leave out' : 'Include'}
                      </Button>
                    }
                  />
                )
              })}
            </TreeRow>
          )}
          {similar.length > 0 && (
            <TreeRow
              compact
              label="Similar, not the same"
              secondary={
                <Count value={totals.similar} title={`${hitsText(totals.similar)} similar`} />
              }
              expandable
              expandId="similar"
              isOpen={toggled.has('similar')}
              onToggleOpen={() => toggle('similar')}
            >
              {similar.map((group) => (
                <TreeRow
                  key={group.signature}
                  compact
                  depth={1}
                  icon={
                    <SegmentsPicture
                      segments={thumbnailOf(group.representative)}
                      sizePx={thumbPx}
                      label=""
                      text={hitPictureText(template, group.representative)}
                    />
                  }
                  label={hitsText(group.hits.length)}
                  onRowClick={() => show(group.representative)}
                  endActions={
                    <Button
                      variant="ghost"
                      size="xs"
                      onClick={() => props.onSearchThese(group.representative)}
                    >
                      Search these too
                    </Button>
                  }
                />
              ))}
            </TreeRow>
          )}
        </div>
        {props.children}
      </SectionRow>
    </div>
  )
}

const isGroupKey = (key: string) => key === 'not-counted' || key === 'similar'

function OptionSwitch({
  label,
  title,
  checked,
  onChange,
}: {
  label: string
  title: string
  checked: boolean
  onChange: (on: boolean) => void
}) {
  return (
    <label className="m-0! flex! items-center gap-0.5" title={title}>
      <Switch size="xs" checked={checked} aria-label={label} onCheckedChange={onChange} />
      {label}
    </label>
  )
}

/**
 * The Only switch: off, every tag of the template's shape counts, split by tag; on, only the tags
 * of its value, which starts as the boxed tag and can be edited. The value typed last comes back
 * when the switch is turned on again.
 */
function OnlyTag({
  literal,
  value,
  onChange,
}: {
  literal: string
  value: readonly string[]
  onChange: (tags: readonly string[]) => void
}) {
  const on = value.length > 0
  const [last, setLast] = useState<readonly string[]>(on ? value : [literal])
  const [draft, setDraft] = useState<string | null>(null)
  const text = draft ?? value.join(', ')
  const commit = () => {
    if (draft === null) return
    setDraft(null)
    const tags = tagLiteralsOf(draft)
    if (!tags.length) return
    setLast(tags)
    onChange(tags)
  }
  return (
    <>
      <OptionSwitch
        label={on ? 'Only' : `Only ${normalizeTag(literal)}`}
        title={`Count only symbols with this tag; off, every tag shaped like ${literal}, split by tag`}
        checked={on}
        onChange={(checked) => {
          setDraft(null)
          if (!checked) setLast(value)
          onChange(checked ? last : [])
        }}
      />
      {on && (
        <Input
          aria-label="Only these tags"
          title="Tags to count, separated by commas"
          size="sm"
          className="h-6 min-w-0"
          value={text}
          onChange={(event) => setDraft(event.target.value)}
          onBlur={commit}
          onKeyDown={(event) => {
            if (event.key === 'Enter') commit()
            if (event.key === 'Escape') {
              event.stopPropagation()
              setDraft(null)
            }
          }}
        />
      )}
    </>
  )
}
