import { memo } from 'react'
import { createPagesBrowserSourceKeeper } from '../app/kept-pages-source'
import type { PdfPagesSource } from '../app/ports'
/**
 * The PDF app's left panel sections (PDF-1 brief, P1-k; plan, "Layout" and decision 12): Pages
 * (thumbnails), Bookmarks (read-only), PDF layers (one switch per optional content group, per tab),
 * Markups (the document's markup layers) and the text hits of the panel's search field, highlighted
 * in the page view. Rows are laid out as in the builder's Objects tree (a section's rows from depth
 * 0, tree lines under a group, an icon per row); every section header has a ⋯ options menu, and the
 * rows of Pages, Bookmarks and both layer sections are selected with a click, ⌘/Ctrl-click and
 * Shift-click. Pages is an `ItemView` (item views plan): Compact list, List or Icons at three
 * sizes, chosen in its menu and saved per browser.
 *
 * On a project's sheets tab (`projectSheets`) Pages is the **Sheets** section, the same section
 * extended: its header filters the register's sheets (search, disciplines, Drawings / Specs, issue,
 * revision state) and that filter is the tab's scroll filter; rows are grouped by discipline
 * (collapsible), each the sheet's number, title, revision and issue with the page row's tags, and
 * "n earlier" opens a sheet's earlier revisions as indented rows; PDFs dropped on it or picked with
 * Add PDFs… go to intake. Page operations that do not apply to sheet files (insert, delete, rotate,
 * reorder, copy and paste, image drop, rename) are not shown there
 * (`./sheets-section/page-operations.ts`).
 *
 * The user's hidden sheets: Hide / Unhide in a sheet's row menus on the selection; the section's ⋯
 * has Show hidden sheets (not remembered, HS6) and Unhide all; shown, a hidden sheet is faded in
 * place with Unhide on hover.
 *
 * Everything inside Pages or Sheets but its section chrome is `./pages-browser`, the code a tile's
 * sheet bar uses too.
 */
import { ChevronsDownUp, ChevronsUpDown, Eye, EyeOff, Plus, RotateCcw } from 'lucide-react'
import { SidebarIcon } from '../../ui/icons/sidebar-icon'
import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react'
import {
  DropdownMenuCheckboxItem,
  DropdownMenuItem,
  DropdownMenuSeparator,
} from '../../ui/components/dropdown-menu'
import { IconButton } from '../../ui/components/icon-button'
import { LayerToggleColumns, VisibilityToggle } from '../../ui/components/layer-toggles'
import { SectionToolbar } from '../../ui/components/section-toolbar'
import { TreeRow } from '../../ui/components/tree-row'
import { expandNodesFromDepth } from '../../ui/lib/expand/levels'
import { useExpandScope, useExpandState } from '../../ui/lib/expand/scope'
import { TreeRowList } from '../../ui/components/tree-row-list'
import type { PdfLeftPanelProps } from '../app/ports'
import { togglePdfSheetBar, useSheetBarShown } from '../app/sheet-bar-preference'
import type { PdfRunCommand } from '../inspector/run-command'
import { capabilityRefusal } from '../store/types'
import { Count, countText } from './count'
import { PdfMarkupLayersSection } from './markup-layers-group'
import { markupLayerRows } from './markup-layers'
import { hasEarlierVersion, usePagesBrowser } from './pages-browser'
import { bookmarkRows, documentOutlineRows, layerRows, visibleBookmarkRows } from './panel-model'
import { CompareResultsSection } from './compare-results-section'
import { StoreSearchSection } from './store-search-section'
import { plainClick, useRowSelection } from './row-selection'
import { SectionRow, sectionChecked } from './section-row'
import { pageScaleTag } from './page-scale-tag'
import { sheetCountText } from './sheets-section/model'
import { onSheetsSectionRequest, takeSheetsSectionRequest } from './sheets-section/reveal'
import { useReaderOutline } from './reader-data'
import { useFollowInSection } from './use-follow-in-section'
import {
  usePdfSectionItemView,
  usePdfSidebarSectionOpen,
  usePdfSidebarSections,
  usePdfSidebarShown,
} from './sidebar-sections'

export { hasEarlierVersion, pageScaleTag }

type SectionId = 'pages' | 'bookmarks' | 'pdfLayers' | 'markupLayers' | 'text'

/** Bookmarks and PDF layers render only their rows in view from 100 rows on (compact rows). */
const COMPACT_LIST_VIRTUALIZE = Object.freeze({ rowHeightPx: 28 })

/**
 * What the markup layers group needs beyond PDF-1's panel props. WIRING for `P2-m`: add
 * `runCommand` to `PdfLeftPanelProps` (`app/ports.ts`) and pass the session's command runner
 * (`pdfCommandRefusal(session.run(activeId, mutate))`); without it the Markups section is not shown.
 */
export interface PdfMarkupPanelProps {
  runCommand?: PdfRunCommand
}

/** The left panel's sections for the active tab. */
export function PdfLeftPanelSections(props: PdfLeftPanelProps & PdfMarkupPanelProps) {
  const {
    document,
    presentation,
    reader,
    query,
    goToPage,
    fitRegion,
    setLayerVisibility,
    setHighlights,
    runCommand,
  } = props
  // Open state per browser, shared with the split's sizes (sidebar split sections plan, S4).
  const sectionOpen = {
    text: usePdfSidebarSectionOpen('text'),
    pages: usePdfSidebarSectionOpen('pages'),
    bookmarks: usePdfSidebarSectionOpen('bookmarks'),
    pdfLayers: usePdfSidebarSectionOpen('pdfLayers'),
    markupLayers: usePdfSidebarSectionOpen('markupLayers'),
  } satisfies Record<SectionId, unknown>
  const open = Object.fromEntries(
    Object.entries(sectionOpen).map(([id, [isOpen]]) => [id, isOpen]),
  ) as Record<SectionId, boolean>
  const toggle = (id: SectionId) => sectionOpen[id][1](!open[id])
  const folders = useExpandState()
  const collapsed = useMemo(() => new Set([...folders.ids].map(Number)), [folders.ids])
  const [keepPagesSource] = useState(createPagesBrowserSourceKeeper)
  const searching = query.trim().length > 0
  // The file's own outline and layers: a store without them shows neither section (they would crowd
  // the Sheets section); the sidebar's customize list says why.
  const bookmarksRefusal = capabilityRefusal(props.capabilities, 'outline', 'Reading bookmarks')
  const pdfLayersRefusal = capabilityRefusal(
    props.capabilities,
    'optionalContent',
    'Showing PDF layers',
  )
  const { bookmarks, layers } = useReaderOutline(reader)
  // The document's own outline (AS16) as its own branch after the file's.
  const outline = document.records.outline
  const marks = useMemo(
    () => [
      ...bookmarkRows(bookmarks, document.pages, query),
      ...documentOutlineRows(outline, document.pages, query, bookmarks.length),
    ],
    [bookmarks, outline, document.pages, query],
  )
  const hasMarks = bookmarks.length > 0 || (outline?.length ?? 0) > 0
  const shownMarks = searching ? marks : visibleBookmarkRows(marks, collapsed)
  const layerList = layerRows(layers, presentation.layerVisibility)
  // Whole-set answers (layer uses on every page), from the document's store.
  const sheetQuery = props.sheets
  const markupLayers = runCommand ? markupLayerRows(document, sheetQuery) : []

  // One selection per list.
  const bookmarkSelection = useRowSelection(shownMarks.map((row) => String(row.index)))
  const layerSelection = useRowSelection(layerList.map((row) => row.id))
  const selectedLayers = layerList.filter((row) => layerSelection.ids.has(row.id))
  const markupLayerSelection = useRowSelection(markupLayers.map((row) => row.id))
  const showLayers = (rows: readonly { id: string }[], visible: boolean) => {
    for (const row of rows) setLayerVisibility(row.id, visible)
  }

  const parentMarks = marks.filter((row) => row.hasChildren).map((row) => row.index)

  // The expand and collapse keys: every bookmark with its depth; none while searching (the rows
  // are flat then).
  const expandScope = useExpandScope({
    nodes: () =>
      searching
        ? []
        : expandNodesFromDepth(
            marks.map((row) => ({
              id: String(row.index),
              depth: row.depth,
              hasChildren: row.hasChildren,
              open: folders.isOpen(String(row.index)),
            })),
          ),
    apply: folders.apply,
  })

  const sectionsRef = useRef<HTMLElement>(null)

  return (
    <section ref={sectionsRef} className="flex flex-col" aria-label="Sidebar sections">
      {searching && props.store && (
        <StoreSearchSection
          store={props.store}
          query={query}
          document={document}
          pageId={presentation.pageId}
          goToPage={goToPage}
          {...(props.goToMarkup ? { goToMarkup: props.goToMarkup } : {})}
          onHitChosen={props.onHitChosen}
          {...(props.locateText ? { locateText: props.locateText } : {})}
          {...(props.pages?.openVersion ? { openVersion: props.pages.openVersion } : {})}
          setHighlights={setHighlights}
        />
      )}
      {props.visualSearch}
      {props.compare && (
        <CompareResultsSection
          documentId={document.documentId}
          compare={props.compare}
          goToPage={goToPage}
        />
      )}
      <PdfPagesSection source={keepPagesSource(props)} query={query} />
      {/* Search mode (FN21) keeps Bookmarks only for its matches. */}
      {!bookmarksRefusal && (searching ? marks.length > 0 : hasMarks) && (
        <SectionRow
          sectionId="bookmarks"
          label="Bookmarks"
          icon={<SidebarIcon id="bookmark" />}
          open={open.bookmarks}
          onToggle={() => toggle('bookmarks')}
          menu={
            <>
              <DropdownMenuItem
                disabled={searching || parentMarks.length === 0}
                onSelect={folders.clear}
              >
                <ChevronsUpDown />
                Expand all
              </DropdownMenuItem>
              <DropdownMenuItem
                disabled={searching || parentMarks.length === 0}
                onSelect={() => folders.apply({ open: [], close: parentMarks.map(String) })}
              >
                <ChevronsDownUp />
                Collapse all
              </DropdownMenuItem>
            </>
          }
        >
          {shownMarks.length === 0 ? (
            <p className="panel-empty">{!hasMarks ? 'No bookmarks' : 'No matching bookmarks'}</p>
          ) : (
            <div className="contents" {...expandScope}>
              <TreeRowList
                items={shownMarks}
                getKey={(row) => String(row.index)}
                virtualize={COMPACT_LIST_VIRTUALIZE}
                renderRow={(row) => {
                  const key = String(row.index)
                  const selected = bookmarkSelection.ids.has(key)
                  return (
                    <TreeRow
                      compact
                      depth={row.depth}
                      icon={<SidebarIcon id="bookmark" />}
                      label={row.title}
                      rowClassName={searching && !row.match ? 'text-muted-foreground' : undefined}
                      description={
                        row.pageId
                          ? undefined
                          : row.documentOutline && row.hasChildren
                            ? undefined
                            : 'This bookmark opens no page of the PDF'
                      }
                      active={selected}
                      selectable
                      selecting={bookmarkSelection.selecting}
                      selected={selected}
                      selectionLabel={`Select bookmark ${row.title}`}
                      onSelectChange={(checked, modifiers) =>
                        bookmarkSelection.check(key, checked, modifiers)
                      }
                      expandable={!searching && row.hasChildren}
                      expandId={row.hasChildren ? key : undefined}
                      isOpen={!collapsed.has(row.index)}
                      onToggleOpen={() => folders.toggle(key)}
                      onClick={(event) => {
                        bookmarkSelection.click(key, event)
                        if (!plainClick(event) || !row.pageId) return
                        if (row.regionMm && fitRegion) fitRegion(row.pageId, row.regionMm)
                        else goToPage(row.pageId, row.pointMm, 'top-left')
                      }}
                    />
                  )
                }}
              />
            </div>
          )}
        </SectionRow>
      )}
      {!pdfLayersRefusal && layerList.length > 0 && (
        <SectionRow
          sectionId="pdfLayers"
          label="PDF layers"
          icon={<SidebarIcon id="pdf-layers" />}
          open={open.pdfLayers}
          onToggle={() => toggle('pdfLayers')}
          secondary={
            <Count
              value={layerList.length}
              title={countText(layerList.length, 'PDF layer', 'PDF layers')}
            />
          }
          description="The PDF's own layers; shown and hidden per tab."
          nested
          selection={{
            selected: sectionChecked(
              layerList.map((row) => row.id),
              layerSelection.ids,
            ),
            selecting: layerSelection.selecting,
            label: 'Select all PDF layers',
            onChange: (checked) =>
              layerSelection.set({
                ids: checked ? layerList.map((row) => row.id) : [],
                anchor: null,
              }),
          }}
          menu={
            <>
              <DropdownMenuItem
                disabled={selectedLayers.length === 0}
                onSelect={() => showLayers(selectedLayers, true)}
              >
                <Eye />
                Show selected
              </DropdownMenuItem>
              <DropdownMenuItem
                disabled={selectedLayers.length === 0}
                onSelect={() => showLayers(selectedLayers, false)}
              >
                <EyeOff />
                Hide selected
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => showLayers(layerList, true)}>
                <Eye />
                Show all
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => showLayers(layerList, false)}>
                <EyeOff />
                Hide all
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                disabled={!layerList.some((row) => row.changed)}
                onSelect={() => {
                  for (const row of layerList)
                    if (row.changed) setLayerVisibility(row.id, !row.visible)
                }}
              >
                <RotateCcw />
                Reset PDF layers
              </DropdownMenuItem>
            </>
          }
        >
          <TreeRowList
            items={layerList}
            getKey={(row) => row.id}
            virtualize={COMPACT_LIST_VIRTUALIZE}
            renderRow={(row) => {
              const selected = layerSelection.ids.has(row.id)
              return (
                <TreeRow
                  compact
                  depth={row.depth + 1}
                  icon={<SidebarIcon id="pdf-layer" />}
                  label={row.name}
                  description={row.changed ? 'Differs from the PDF default' : undefined}
                  rowClassName={row.visible ? undefined : 'text-muted-foreground'}
                  active={selected}
                  selectable
                  selecting={layerSelection.selecting}
                  selected={selected}
                  selectionLabel={`Select layer ${row.name}`}
                  onSelectChange={(checked, modifiers) =>
                    layerSelection.check(row.id, checked, modifiers)
                  }
                  onClick={(event) => layerSelection.click(row.id, event)}
                  trailing={
                    <LayerToggleColumns>
                      <VisibilityToggle
                        state={row.visible ? 'shown' : 'hidden'}
                        name={row.name}
                        onToggle={() => setLayerVisibility(row.id, !row.visible)}
                      />
                    </LayerToggleColumns>
                  }
                />
              )
            }}
          />
        </SectionRow>
      )}
      {runCommand && (
        <PdfMarkupLayersSection
          document={document}
          run={runCommand}
          query={sheetQuery}
          locks={props.markupLayerLocks}
          open={open.markupLayers}
          onToggle={() => toggle('markupLayers')}
          selected={markupLayerSelection.ids}
          selecting={markupLayerSelection.selecting}
          onRowClick={markupLayerSelection.click}
          onRowCheck={markupLayerSelection.check}
          onAllCheck={(checked) =>
            markupLayerSelection.set({
              ids: checked ? markupLayers.map((row) => row.id) : [],
              anchor: null,
            })
          }
        />
      )}
    </section>
  )
}

/** The default `renderLeftPanel` of `PdfApp`. */
export function renderPdfLeftPanel(props: PdfLeftPanelProps & PdfMarkupPanelProps): ReactNode {
  return <PdfLeftPanelSections key={props.presentation.id} {...props} />
}

/** Only browser inputs, not the surrounding app chrome, render the sheet rows. */
const PdfPagesSection = memo(function PdfPagesSection({
  source,
  query,
}: {
  source: PdfPagesSource
  query: string
}) {
  const { document, presentation } = source
  const [open, setOpen] = usePdfSidebarSectionOpen('pages')
  // The Pages view, per browser (item views plan, V4): Compact list (no pictures), List or Icons.
  const [pageView, setPageView] = usePdfSectionItemView('pages')
  // The page menu's Show in Pages and Rename (the canvas context menu): the section opens and the
  // page's row is selected and shown, for Rename with its label in edit; a hidden Pages is shown
  // for now (sidebar customize plan, C9).
  const sidebarSections = usePdfSidebarSections()
  // Hidden beside a sheet bar, the section's selection is not what the user sees (SHB6).
  const sectionShown = usePdfSidebarShown(sidebarSections, 'pages')
  const sheetBarShown = useSheetBarShown()
  const revealSection = () => {
    if (sidebarSections) sidebarSections.reveal('pages')
    else setOpen(true)
  }
  // The section's rows, menus, selection and drag: the same code as a tile's sheet bar (SHB8).
  const browser = usePagesBrowser({
    ...source,
    query,
    view: pageView,
    onViewChange: setPageView,
    onReveal: revealSection,
    listed: sectionShown || !sheetBarShown,
  })
  // A project's sheets tab: Pages is the Sheets section (SR15), sheet files take no page edits.
  const projectTab = source.projectSheets
  const { sheetsSection, pages, searching, filtered, addSheetPdfs } = browser
  // Every request that opens the tab opens the Sheets section (`requestSheetsSection`).
  useEffect(() => {
    if (!projectTab) return
    const take = () => {
      if (!takeSheetsSectionRequest()) return
      revealSection()
    }
    take()
    return onSheetsSectionRequest(take)
  }, [projectTab, sidebarSections])
  // Split (docked), the Pages section follows the page being read in its own scroll, never the
  // sidebar's (sidebar split sections plan, "Following the document").
  useFollowInSection(presentation.pageId, (pageId) => browser.viewRef.current?.reveal(pageId))
  return (
    <SectionRow
      sectionId="pages"
      sectionRef={sheetsSection ? browser.dropRef : undefined}
      attributes={
        sheetsSection
          ? {
              'data-project-sheets-section': sheetsSection.tab.projectId,
              'data-sheet-count': sheetsSection.shown,
              'data-sheets-hidden-count': sheetsSection.facets.hidden,
            }
          : undefined
      }
      toolbar={
        sheetsSection && sheetsSection.registered > 0 ? (
          browser.sheetsHeader
        ) : browser.pageLimitChip ? (
          <SectionToolbar>{browser.pageLimitChip}</SectionToolbar>
        ) : undefined
      }
      label={sheetsSection ? 'Sheets' : 'Pages'}
      icon={<SidebarIcon id={sheetsSection ? 'doc-sheets' : 'doc-sheet'} />}
      open={open}
      onToggle={() => setOpen(!open)}
      secondary={
        sheetsSection && sheetsSection.registered > 0 ? (
          // The count in words ("11 of 312 sheets · 9 hidden"); Clear is in the toolbar.
          <span className="tabular-nums" data-sheets-count data-project-sheets-count>
            {sheetCountText(
              sheetsSection.shown,
              sheetsSection.facets.total,
              sheetsSection.facets.hidden,
            )}
          </span>
        ) : sheetsSection ? (
          <Count
            value={sheetsSection.shown}
            title={sheetCountText(
              sheetsSection.shown,
              sheetsSection.facets.total,
              sheetsSection.facets.hidden,
            )}
          />
        ) : filtered ? (
          <Count
            value={pages.length}
            title={`${searching ? countText(pages.length, 'matching page', 'matching pages') : browser.pageLimitChip ? countText(pages.length, 'listed page', 'listed pages') : countText(pages.length, 'page without takeoff', 'pages without takeoff')} of ${document.pages.length}`}
          />
        ) : (
          <Count
            value={document.pages.length}
            title={countText(document.pages.length, 'page', 'pages')}
          />
        )
      }
      actions={
        sheetsSection ? (
          <IconButton
            variant="ghost"
            size="icon-xs"
            label="Add PDFs…"
            tooltip="Add drawing sets or spec books"
            data-testid="project-sheets-add"
            onClick={addSheetPdfs}
          >
            <Plus />
          </IconButton>
        ) : undefined
      }
      menu={
        <>
          {browser.sectionMenu}
          <DropdownMenuSeparator />
          {/* The same setting as View › Sheet bar. */}
          <DropdownMenuCheckboxItem
            checked={sheetBarShown}
            data-sheets-show-bar
            onCheckedChange={() => togglePdfSheetBar()}
          >
            Show sheet bar
          </DropdownMenuCheckboxItem>
        </>
      }
    >
      {browser.renderList()}
    </SectionRow>
  )
})
