/**
 * The sheet bar of one pages tile (the look and behaviour of `mockups/pdf-sheet-bar.html`): the
 * Sheets or Pages section in a band of the tile, with everything it does, from the same code
 * (`usePagesBrowser`, SHB8). At its left end previous and next, Back and the current sheet opening
 * Go to sheet, the discipline chips under them; at its right end the search, Filter, the count, Add
 * and ⋯ (the section's menu, then the bar's group); in between the list, `ItemView` in a bar's
 * flow, slim discipline dividers among its sheets (SHB12). The Collections dropdown follows the
 * chips, where the bar's height puts it (`sheetBarCollectionsPlace`).
 *
 * A wide bar's chips, search and dropdown move into Filter under 640 px (a container query,
 * `sheet-bar.css`), the name of a collection on staying in the bar; a low one puts both ends on one
 * line (`sheetBarIsLow`). Height, view and position are one
 * preference for every tile (`useSheetBarPreference`); a short tile shows fewer lines without
 * touching it (SHB4). The list follows the current sheet, but not under the pointer.
 *
 * It renders only while the bar is on, from `PdfApp`'s `renderTileBand`, so a bar that is off costs
 * nothing. The band takes the tile on a press and on focus: a control's command, which reads the
 * active tile, then runs on this one.
 */
import {
  ArrowLeft,
  ChevronDown,
  ChevronsLeft,
  ChevronsRight,
  Ellipsis,
  ListFilter,
  Plus,
  Search,
} from 'lucide-react'
import {
  type ChangeEvent,
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react'
import { ownerWindow } from '../../../app-windows/owner'
import { useTileWindow } from '../../../app-windows/tile-window-context'
import type { ResolvedAction } from '../../../shell/actions/registry'
import { liveActionState, useLiveActionState } from '../../../shell/actions/live-disabled'
import { Button } from '../../../ui/components/button'
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from '../../../ui/components/dropdown-menu'
import { IconButton } from '../../../ui/components/icon-button'
import { itemBarItemWidth } from '../../../ui/components/item-view-model'
import { Popover, PopoverContent, PopoverTrigger } from '../../../ui/components/popover'
import { SectionToolbar, SectionToolbarSearch } from '../../../ui/components/section-toolbar'
import { SimpleTooltip } from '../../../ui/components/tooltip'
import type { PdfPagesSource } from '../../app/ports'
import { createPagesBrowserSourceKeeper } from '../../app/kept-pages-source'
import type { ProjectSheetTab } from '../../app/project-sheet-tab'
import type { PdfSheetBarPosition } from '../../app/preferences'
import { PDF_SHEET_BAR_MAX_LINES } from '../../app/preferences'
import { type SheetBarPreference, useSheetBarPreference } from '../../app/sheet-bar-preference'
import { countText } from '../count'
import type { PagesBrowser } from '../pages-browser'
import { usePagesBrowser } from '../pages-browser'
import { CollectionsMenu } from '../sheets-section/collections-menu'
import { sheetCountText, type SheetsGridGroupKey, toggledDiscipline } from '../sheets-section/model'
import type { SheetGroupLabel } from '../sheets-section/sheet-rows'
import { type PdfSidebarSections, usePdfSidebarShown } from '../sidebar-sections'
import type { SheetBarHeights } from './sheet-bar-heights'
import { SheetBarGrip } from './sheet-bar-grip'
import {
  SHEET_BAR_SEAM_PX,
  sheetBarCollectionsPlace,
  sheetBarFilterCount,
  sheetBarFlow,
  sheetBarHeight,
  sheetBarIsLow,
  sheetBarLines,
  sheetBarMaxLines,
  sheetBarWheelScroll,
} from './sheet-bar-model'
import './sheet-bar.css'
import { SearchClearButton } from '../../../ui/components/search-clear'

/** What a bar needs of the app beyond its presentation. */
export interface SheetBarHost {
  /** The app's command `id` as resolved now, on the active tile; undefined: not offered. */
  command(id: string): ResolvedAction | undefined
  /** Only navigation commands invalidate the bar when their displayed state changes. */
  commandState?: readonly ResolvedAction[]
  sections: PdfSidebarSections
  /** Where the bar says what it takes from its tile (`tileBandBottomPx`). */
  heights: SheetBarHeights
  /** Opens the sidebar, for its Show in sidebar. */
  openSidebar(): void
}

export function SheetBar({ source, host }: { source: PdfPagesSource; host: SheetBarHost }) {
  const [keepSource] = useState(createPagesBrowserSourceKeeper)
  return <SheetBarContent source={keepSource(source)} host={host} />
}

const SheetBarContent = memo(function SheetBarContent({
  source,
  host,
}: {
  source: PdfPagesSource
  host: SheetBarHost
}) {
  const preference = useSheetBarPreference()
  const { view, position } = preference
  const presentationId = source.presentation.id
  const [maxLines, setMaxLines] = useState(PDF_SHEET_BAR_MAX_LINES)
  const lines = sheetBarLines(preference.lines, maxLines)
  const flow = sheetBarFlow(lines)
  const heightPx = sheetBarHeight(lines, view)
  // A plain PDF's search is the bar's own, kept with its tab; a Sheets tab's is the tab's filter
  // (STB2).
  const { browserState } = source
  const subscribeState = useCallback(
    (listener: () => void) => browserState.subscribe(presentationId, listener),
    [browserState, presentationId],
  )
  const readQuery = () => browserState.barQuery(presentationId)
  const query = useSyncExternalStore(subscribeState, readQuery, readQuery)
  const setQuery = (next: string) => browserState.setBarQuery(presentationId, next)
  const browser = usePagesBrowser({
    ...source,
    query,
    view,
    onViewChange: (next) => preference.set({ view: next }),
    barFlow: flow,
  })
  const { sheetsSection, viewRef } = browser
  const tile = useTileWindow()
  // A page asked for (Show in Pages, Rename) must be listed.
  const revealing = source.revealPage?.pageId
  useEffect(() => {
    if (revealing) browserState.setBarQuery(presentationId, '')
  }, [revealing, browserState, presentationId])

  // A short tile falls back to fewer lines (SHB4), measured without a render per frame.
  const rootRef = browser.dropRef
  useLayoutEffect(() => {
    const tileElement = rootRef.current?.closest('.workspace-tile')
    if (!tileElement) return
    const read = () =>
      setMaxLines(
        Math.min(PDF_SHEET_BAR_MAX_LINES, sheetBarMaxLines(tileElement.clientHeight, view)),
      )
    read()
    const observer = new (ownerWindow(tileElement).ResizeObserver)(read)
    observer.observe(tileElement)
    return () => observer.disconnect()
  }, [rootRef, view.mode, view.size])

  const { heights } = host
  useLayoutEffect(() => {
    heights.report(presentationId, position === 'bottom' ? heightPx : 0)
  }, [heights, presentationId, position, heightPx])
  useLayoutEffect(() => () => heights.report(presentationId, null), [heights, presentationId])

  // Follows the current sheet as the view scrolls, never under the pointer (it would fight a scroll).
  // Read as `:hover`: React's enter and leave count a portalled menu of the bar as inside it, so
  // leaving through one would stop the list following for good. A new flow or view always comes
  // back to the sheet, whatever the pointer is over (the grip, after a resize), and an open label
  // stays where it is.
  const pageId = source.presentation.pageId
  const followed = useRef(pageId)
  const renaming = useRef(false)
  renaming.current = browser.renaming
  useEffect(() => {
    const moved = pageId !== followed.current
    followed.current = pageId
    if (!pageId || renaming.current) return
    if (moved && rootRef.current?.matches(':hover')) return
    // A sheet already in view needs only its highlight changed. Centering every page
    // crossing scrolls the bar and remounts thumbnails even when all required items are visible.
    const frame = tile.window.requestAnimationFrame(() => {
      if (moved) viewRef.current?.reveal(pageId)
      else viewRef.current?.center(pageId)
    })
    return () => tile.window.cancelAnimationFrame(frame)
  }, [pageId, flow, view.mode, view.size, tile, viewRef, rootRef])

  // A wheel over one line scrolls it sideways. Not passive, and on the frame: the list inside may
  // come and go with its rows. The band is outside the drawing's surface, so nothing else hears it.
  const listRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const list = listRef.current
    if (!list || flow !== 'row') return
    const wheel = (event: WheelEvent) => {
      const scroller = viewRef.current?.scroller()
      if (!scroller) return
      const step = itemBarItemWidth(view.mode, view.size)
      const scroll = sheetBarWheelScroll(event, step, scroller.clientWidth)
      if (scroll === null) return
      event.preventDefault()
      scroller.scrollLeft += scroll
    }
    list.addEventListener('wheel', wheel, { passive: false })
    return () => list.removeEventListener('wheel', wheel)
  }, [flow, viewRef, view.mode, view.size])

  const low = sheetBarIsLow(heightPx)
  const search = sheetsSection
    ? {
        value: sheetsSection.filter.query,
        onChange: (event: ChangeEvent<HTMLInputElement>) =>
          sheetsSection.setFilter({ ...sheetsSection.filter, query: event.target.value }),
      }
    : {
        value: query,
        onChange: (event: ChangeEvent<HTMLInputElement>) => setQuery(event.target.value),
      }
  const searchLabel = sheetsSection ? 'Search sheets by number or title' : 'Search pages'
  const add = sheetsSection ? (
    <IconButton
      size="icon-xs"
      label="Add PDFs…"
      tooltip="Add drawing sets or spec books"
      data-sheet-bar-add
      onClick={browser.addSheetPdfs}
    >
      <Plus />
    </IconButton>
  ) : (
    browser.insertBlankPage && (
      <IconButton
        size="icon-xs"
        label="Insert blank page"
        data-sheet-bar-add
        onClick={browser.insertBlankPage}
      >
        <Plus />
      </IconButton>
    )
  )
  const menu = <BarMenu browser={browser} host={host} preference={preference} />
  return (
    <div
      ref={rootRef}
      role="region"
      aria-label="Sheet bar"
      className="sheet-bar"
      data-sheet-bar={presentationId}
      data-position={position}
      data-low={low}
      data-flow={flow}
      data-lines={lines}
      data-collections={sheetBarCollectionsPlace(heightPx)}
      style={{ height: heightPx - SHEET_BAR_SEAM_PX }}
    >
      <SheetBarGrip
        lines={lines}
        maxLines={maxLines}
        position={position}
        view={view}
        onLines={(next) => preference.set({ lines: next })}
      />
      <div className="sheet-bar-body">
        <div className="sheet-bar-end" data-end="start">
          <div className="sheet-bar-line">
            <BarNavigation source={source} browser={browser} host={host} />
          </div>
          {sheetsSection && sheetsSection.registered > 0 && (
            <div className="sheet-bar-chip-row" data-on={!!sheetsSection.activeCollection}>
              {sheetsSection.facets.disciplines.length > 0 && (
                <div className="sheet-bar-chips" role="group" aria-label="Disciplines">
                  {sheetsSection.facets.disciplines.map((discipline) => (
                    <button
                      key={discipline.key}
                      type="button"
                      className="sheet-bar-chip"
                      aria-pressed={sheetsSection.filter.disciplines.includes(discipline.key)}
                      title={`${discipline.label}: ${discipline.count}`}
                      data-sheet-bar-chip={discipline.key}
                      onClick={() =>
                        sheetsSection.setFilter(
                          toggledDiscipline(sheetsSection.filter, discipline.key),
                        )
                      }
                    >
                      {discipline.code}
                    </button>
                  ))}
                </div>
              )}
              <CollectionsMenu section={sheetsSection} hook="data-sheet-bar-collections" />
            </div>
          )}
        </div>
        <div ref={listRef} className="sheet-bar-list">
          {browser.renderList({
            renderGroupHeader: (group) =>
              sheetsSection && (
                <BarDivider
                  {...browser.sheetGroupLabel(group.id)}
                  groupKey={group.id as SheetsGridGroupKey}
                  open={group.open}
                  tab={sheetsSection.tab}
                />
              ),
          })}
        </div>
        <div className="sheet-bar-end" data-end="finish">
          <div className="sheet-bar-line">
            <div className="sheet-bar-search">
              <Search aria-hidden />
              <input
                {...search}
                aria-label={searchLabel}
                placeholder={sheetsSection ? 'Number or title' : 'Search pages'}
                data-sheet-bar-search
              />
              <SearchClearButton value={search.value} className="mr-0" />
            </div>
            {browser.pageLimitChip}
            <BarFilter
              browser={browser}
              position={position}
              search={search}
              searchLabel={searchLabel}
            />
            {low && add}
            {low && menu}
          </div>
          {!low && (
            <div className="sheet-bar-line" data-end-line>
              <span className="sheet-bar-count" data-sheet-bar-count>
                {barCountText(source, browser)}
              </span>
              {add}
              {menu}
            </div>
          )}
        </div>
      </div>
    </div>
  )
})

/** The count of the list ("11 of 312 sheets · 9 hidden", "38 pages"). */
function barCountText({ document }: PdfPagesSource, browser: PagesBrowser): string {
  const { sheetsSection, pages, filtered } = browser
  if (sheetsSection)
    return sheetCountText(
      sheetsSection.shown,
      sheetsSection.facets.total,
      sheetsSection.facets.hidden,
    )
  const all = countText(document.pages.length, 'page', 'pages')
  return filtered ? `${pages.length} of ${all}` : all
}

/**
 * Previous and next, Back and the current sheet. The commands read the active tile, so another
 * tile's bar shows none of its reasons: a press takes this tile first, then they are its own.
 */
function BarNavigation({
  source,
  browser,
  host,
}: {
  source: PdfPagesSource
  browser: PagesBrowser
  host: SheetBarHost
}) {
  const sheets = !!browser.sheetsSection
  const previousId = sheets ? 'set-previous-sheet' : 'previous-page'
  const nextId = sheets ? 'set-next-sheet' : 'next-page'
  const previousState = useLiveActionState(host.command(previousId) ?? {})
  const nextState = useLiveActionState(host.command(nextId) ?? {})
  const reason = (action: { disabledReason?: string } | undefined) =>
    source.reading === false ? undefined : (action?.disabledReason ?? undefined)
  const button = (id: string, fallback: string, live: { disabledReason?: string }) => {
    const action = host.command(id)
    const disabledReason = reason(live)
    return {
      label: action?.label ?? fallback,
      ...(action?.shortcut ? { shortcut: action.shortcut } : {}),
      ...(disabledReason ? { disabledReason } : {}),
      disabled: !!disabledReason || !action,
      wrap: true,
      size: 'icon-xs' as const,
      onClick: () => {
        const current = host.command(id)
        if (current && (source.reading === false || !liveActionState(current).disabled))
          current.run()
      },
    }
  }
  const { document, presentation } = source
  const pageIndex = document.pages.findIndex((page) => page.id === presentation.pageId)
  const currentLabel = sheets
    ? (browser.pages.find((row) => row.pageId === presentation.pageId)?.label ??
      document.pages[pageIndex]?.label ??
      'Go to sheet')
    : pageIndex < 0
      ? 'Go to page'
      : `Page ${pageIndex + 1} of ${document.pages.length}`
  const goTo = host.command(sheets ? 'go-to-sheet' : 'go-to-page')
  return (
    <>
      <IconButton {...button(previousId, 'Previous', previousState)} data-sheet-bar-previous>
        <ChevronsLeft />
      </IconButton>
      <IconButton {...button(nextId, 'Next', nextState)} data-sheet-bar-next>
        <ChevronsRight />
      </IconButton>
      <IconButton
        {...button('link-back', 'Back', host.command('link-back') ?? {})}
        data-sheet-bar-back
      >
        <ArrowLeft />
      </IconButton>
      <SimpleTooltip content={goTo?.label ?? 'Go to sheet'} shortcut={goTo?.shortcut}>
        <Button
          variant="ghost"
          size="xs"
          className="sheet-bar-current"
          disabled={!goTo}
          data-sheet-bar-current
          onClick={() => host.command(sheets ? 'go-to-sheet' : 'go-to-page')?.run()}
        >
          <span className="truncate">{currentLabel}</span>
          <ChevronDown />
        </Button>
      </SimpleTooltip>
    </>
  )
}

/**
 * Filter, with a count while filters are on: `SheetsSectionHeader` as it is, in a popover, where
 * the chips and the search of a narrow bar are. On a plain PDF, the search of a narrow bar alone.
 */
function BarFilter({
  browser,
  position,
  search,
  searchLabel,
}: {
  browser: PagesBrowser
  position: PdfSheetBarPosition
  search: { value: string; onChange: (event: ChangeEvent<HTMLInputElement>) => void }
  searchLabel: string
}) {
  const { sheetsSection } = browser
  const side = position === 'top' ? 'bottom' : 'top'
  if (!sheetsSection)
    return (
      <Popover>
        <PopoverTrigger asChild>
          <IconButton
            size="icon-xs"
            label="Search pages"
            className="sheet-bar-narrow-only"
            data-sheet-bar-search-open
          >
            <Search />
          </IconButton>
        </PopoverTrigger>
        <PopoverContent side={side} align="end" className="w-64 overflow-hidden p-0">
          <SectionToolbar className="border-t-0 border-b-0">
            <SectionToolbarSearch {...search} aria-label={searchLabel} placeholder="Search pages" />
          </SectionToolbar>
        </PopoverContent>
      </Popover>
    )
  if (sheetsSection.registered === 0) return null
  const count = sheetBarFilterCount(sheetsSection.filter, sheetsSection.hidden.show)
  return (
    <Popover>
      <PopoverTrigger asChild>
        <IconButton
          size="icon-xs"
          label={count ? `Filters, ${count} on` : 'Filters'}
          tooltip="Filters"
          className="sheet-bar-filter"
          data-sheet-bar-filter={count}
        >
          <ListFilter />
          {count > 0 && <span className="sheet-bar-filter-count">{count}</span>}
        </IconButton>
      </PopoverTrigger>
      <PopoverContent
        side={side}
        align="end"
        className="w-[400px] max-w-[calc(100vw-16px)] overflow-hidden p-0"
        data-sheet-bar-filters
      >
        {browser.sheetsHeader}
        <div className="sheet-bar-filters-count">
          {sheetCountText(
            sheetsSection.shown,
            sheetsSection.facets.total,
            sheetsSection.facets.hidden,
          )}
        </div>
      </PopoverContent>
    </Popover>
  )
}

/** ⋯: the section's menu with its view choice (`sectionMenu`), then the bar's own group. */
function BarMenu({
  browser,
  host,
  preference,
}: {
  browser: PagesBrowser
  host: SheetBarHost
  preference: SheetBarPreference
}) {
  const name = browser.sheetsSection ? 'Sheets' : 'Pages'
  const sectionShown = usePdfSidebarShown(host.sections, 'pages')
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <IconButton
          size="icon-xs"
          label="Section menu"
          tooltip="View, size and more"
          data-sheet-bar-menu
        >
          <Ellipsis />
        </IconButton>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-60">
        {browser.sectionMenu}
        <DropdownMenuSeparator />
        <DropdownMenuLabel className="text-xs font-medium text-muted-foreground">
          Sheet bar
        </DropdownMenuLabel>
        <DropdownMenuSub>
          <DropdownMenuSubTrigger data-sheet-bar-position>
            <span className="flex-1">Position</span>
            <span className="pl-3 text-muted-foreground">
              {preference.position === 'top' ? 'Top' : 'Bottom'}
            </span>
          </DropdownMenuSubTrigger>
          <DropdownMenuSubContent>
            <DropdownMenuRadioGroup
              value={preference.position}
              onValueChange={(value) =>
                preference.set({ position: value === 'bottom' ? 'bottom' : 'top' })
              }
            >
              <DropdownMenuRadioItem value="top">Top</DropdownMenuRadioItem>
              <DropdownMenuRadioItem value="bottom">Bottom</DropdownMenuRadioItem>
            </DropdownMenuRadioGroup>
          </DropdownMenuSubContent>
        </DropdownMenuSub>
        <DropdownMenuCheckboxItem
          checked={sectionShown}
          data-sheet-bar-in-sidebar
          onCheckedChange={(checked) => {
            host.sections.setHidden('pages', checked !== true)
            if (checked === true) host.openSidebar()
          }}
        >
          {`Show ${name} in sidebar`}
        </DropdownMenuCheckboxItem>
        <DropdownMenuItem data-sheet-bar-hide onSelect={() => preference.set({ shown: false })}>
          Hide sheet bar
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** A slim discipline divider (SHB12): its code, a fold chevron, its name and count as a tooltip. */
const BarDivider = memo(function BarDivider({
  groupKey,
  open,
  tab,
  label,
  code,
  count,
  ariaLabel,
}: SheetGroupLabel & {
  groupKey: SheetsGridGroupKey
  open: boolean
  tab: Pick<ProjectSheetTab, 'toggleSectionGroup'>
}) {
  return (
    <SimpleTooltip content={`${label}: ${count}`} side="bottom">
      <button
        type="button"
        className="sheet-bar-divider"
        aria-expanded={open}
        aria-label={ariaLabel}
        data-sheets-group={groupKey}
        data-sheet-bar-divider={groupKey}
        onClick={() => tab.toggleSectionGroup(groupKey)}
      >
        <span>{code}</span>
        <ChevronDown aria-hidden />
      </button>
    </SimpleTooltip>
  )
})
