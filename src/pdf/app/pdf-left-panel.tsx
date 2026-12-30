import { usePhone } from '../../ui/lib/device-layout'
import { useTileWindow } from '../../app-windows/tile-window-context'
import { type ReactNode, useEffect, useRef } from 'react'
import { DockPanel } from '../../ui/components/dock-panel'
import {
  SIDEBAR_FIELD_BUTTON_CLASS as FIELD_BUTTON_CLASS,
  SIDEBAR_SEARCH_HEADER_CLASS,
} from '../../ui/components/sidebar-search-field'
import {
  keepMenuOpen,
  SidebarFindCounter,
  SidebarFindField,
  SidebarSearchToggles,
  sidebarResultButtons,
  useSidebarResultsKeys,
} from '../../ui/components/sidebar-find-field'
import { Separator } from '../../ui/components/separator'
import { DropdownMenuCheckboxItem } from '../../ui/components/dropdown-menu'
import { SplitSections, useSplitSectionOrder } from '../../ui/components/split-sections'
import {
  PdfSidebarCustomizeBody,
  type PdfSidebarCustomizeFacts,
  PdfSidebarCustomizeToggle,
} from '../panel/sidebar-customize'
import {
  type PdfSidebarSections,
  PdfSidebarSectionsProvider,
  usePdfSidebarEditing,
  usePdfSidebarHeights,
  usePdfSidebarOrder,
} from '../panel/sidebar-sections'
import { PDF_PANEL_WIDTHS } from './preferences'
import { setPdfSearchOptions, usePdfSearchMode, usePdfSearchOptions } from './search-mode'

export interface PdfLeftPanelHostProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  width: number
  onWidthChange: (width: number) => void
  narrow: boolean
  query: string
  onQueryChange: (query: string) => void
  /** A document is open in the active tab (the search needs one). */
  hasDocument: boolean
  /**
   * What the sections' place says with no document; null: nothing, as on a board tab, which shows
   * no PDF. Default "No PDF open".
   */
  emptyText?: string | null
  /**
   * MOUNT POINT for `P1-k`: the sections (Pages, Bookmarks, Layers, search hits), rendered by
   * `PdfApp` through its `renderLeftPanel` prop. Absent: nothing to show yet.
   */
  children?: ReactNode
  /**
   * The first sections, with or without an open PDF: the Set panel of the active set and its Text
   * in set, split and resized as the others.
   */
  top?: ReactNode
  /** The last sections, with or without an open PDF: the Recent section (as Bluebeam's Recent Files). */
  bottom?: ReactNode
  /** The sections' open state and heights; absent: each section keeps its own, all open. */
  sections?: PdfSidebarSections
  /**
   * A board tab: `children` are the board's sections (References, Sources, Contents), shown with no
   * document, and the search filters them.
   */
  board?: boolean
  /**
   * Changes when the search field should take the focus, its text selected (Clip to board on a
   * board; Find).
   */
  searchFocusRequest?: number
  /**
   * Find in the field: Enter and ⇧Enter step, Esc ends search mode, and the counter with ▲ ▼ shows
   * at the field's right end while search mode lasts. Absent: none (a board's search).
   */
  find?: { step(step: 1 | -1): void; end(): void }
  /**
   * The active tab's store has register sheets (`capabilities.sheets`): the field's options menu
   * offers Include earlier revisions.
   */
  earlierRevisions?: boolean
  /** What the edit mode's list greys on a PDF tab (sidebar customize plan, C8); absent: none. */
  customizeFacts?: PdfSidebarCustomizeFacts
}

/**
 * The PDF app's left panel (plan, "Layout"): one panel with sections and the search field on top,
 * which searches page labels, bookmarks and text. The Objects panel's look and sizes. Docked, each
 * open section scrolls on its own and the sections share the height (sidebar split sections plan),
 * the Set panel first among them. As an overlay (narrow windows) it scrolls as one.
 */
export function PdfLeftPanelHost({
  open,
  onOpenChange,
  width,
  onWidthChange,
  narrow,
  query,
  onQueryChange,
  hasDocument,
  emptyText = 'No PDF open',
  children,
  top,
  bottom,
  sections,
  board = false,
  searchFocusRequest = 0,
  customizeFacts,
  find,
  earlierRevisions = false,
}: PdfLeftPanelHostProps) {
  const phone = usePhone()
  // Subscribed here: a section's toggle or height renders the split, not the app around.
  const heights = usePdfSidebarHeights(sections)
  // Edit mode (sidebar customize plan, C2, C4): the list in place of the sections, which are not
  // mounted meanwhile, so each comes back as it was; it ends when the sidebar closes.
  const editing = usePdfSidebarEditing(sections)
  useEffect(() => {
    if (!open) sections?.setEditing(false)
  }, [open, sections])
  const order = usePdfSidebarOrder(sections)
  const shown = hasDocument || board
  const empty = !shown && emptyText !== null && <PdfSidebarEmpty text={emptyText} />
  const search = useRef<HTMLInputElement | null>(null)
  const tileWindow = useTileWindow()
  const counted = !!find && !!query.trim()
  const focusSeen = useRef(searchFocusRequest)
  useEffect(() => {
    if (focusSeen.current === searchFocusRequest || !open) return
    focusSeen.current = searchFocusRequest
    // Once the panel that opens with the request has rendered its field. Find from a tile window
    // (no side panels there, TW7) brings the window with the panel forward first.
    const frame = tileWindow.window.requestAnimationFrame(() => {
      search.current?.ownerDocument.defaultView?.focus()
      search.current?.focus()
      search.current?.select()
    })
    return () => tileWindow.window.cancelAnimationFrame(frame)
  }, [searchFocusRequest, open, tileWindow])
  // The search results: ↓ in the field goes to the first, ↑ and ↓ step through them, ↑ on the first
  // goes back. A result clicked or taken with Enter leaves the focus in the field, so Enter goes on
  // to the next hit from there (the shared find row's, `sidebar-find-field`).
  const {
    results,
    onKeyDown: onResultsKeyDown,
    onMouseDown: onResultsMouseDown,
  } = useSidebarResultsKeys({
    field: search,
    active: !!find && !!query.trim(),
    win: tileWindow.window,
  })
  const options = usePdfSearchOptions()
  const body =
    shown || top || bottom ? (
      <SplitSections
        heights={heights}
        onHeightChange={(id, heightPx) => sections?.setHeight(id, heightPx)}
        order={order}
      >
        {top}
        {shown ? children : empty}
        {bottom}
      </SplitSections>
    ) : (
      empty
    )
  return (
    <DockPanel
      open={open}
      onOpenChange={onOpenChange}
      side="left"
      isDocked={!narrow}
      phoneSheet={phone}
      width={width}
      onWidthChange={onWidthChange}
      minWidth={PDF_PANEL_WIDTHS.left.min}
      maxWidth={PDF_PANEL_WIDTHS.left.max}
      title="Sidebar"
      headerSize="sm"
      // The field has no border: the focus ring is the whole header's.
      headerClassName={SIDEBAR_SEARCH_HEADER_CLASS}
      showCloseButton={false}
      className="tools-panel"
      splitBody
      headerContent={
        // The header's row: the borderless field, its buttons and Customize sections.
        <div className="flex h-full w-full items-center" data-sidebar-find-field>
          <SidebarFindField
            fieldRef={search}
            aria-label="Search the sidebar"
            // Short beside the field's buttons (the panel is 240 px at its narrowest).
            placeholder={board ? 'Search sources and the board…' : 'Search…'}
            query={query}
            onQueryChange={onQueryChange}
            find={find}
            resultButtons={() => sidebarResultButtons(results.current)}
            disabled={!shown || editing}
          />
          {find && (
            <div className="flex shrink-0 items-center" data-sidebar-find-tools>
              {counted && <PdfFindCounter step={find.step} />}
              <SidebarSearchToggles
                options={options}
                onOptionsChange={setPdfSearchOptions}
                disabled={!shown || editing}
                field={search}
                // Pressed while an option only the menu shows is on (Include earlier revisions).
                menuPressed={earlierRevisions && options.includeEarlier}
                menu={
                  earlierRevisions && (
                    <DropdownMenuCheckboxItem
                      checked={options.includeEarlier}
                      onSelect={keepMenuOpen}
                      data-project-search-earlier
                      onCheckedChange={(on) => setPdfSearchOptions({ includeEarlier: on === true })}
                    >
                      Include earlier revisions
                    </DropdownMenuCheckboxItem>
                  )
                }
              />
            </div>
          )}
          {sections && (
            <>
              <Separator orientation="vertical" className="mx-1 h-4" />
              <PdfSidebarCustomizeToggle sections={sections} className={FIELD_BUTTON_CLASS} />
            </>
          )}
        </div>
      }
    >
      {/* `contents`: the split body lays out the sections, this only hears the results' keys. */}
      <div
        ref={results}
        className="contents"
        onKeyDown={onResultsKeyDown}
        onMouseDown={onResultsMouseDown}
      >
        {sections ? (
          <PdfSidebarSectionsProvider value={sections}>
            {editing ? (
              <PdfSidebarCustomizeBody
                sections={sections}
                group={board ? 'board' : 'pdf'}
                facts={customizeFacts}
              />
            ) : (
              body
            )}
          </PdfSidebarSectionsProvider>
        ) : (
          body
        )}
      </div>
    </DockPanel>
  )
}

/** The counter at the right end of the search field: the PDF's search mode's. */
function PdfFindCounter({ step }: { step(step: 1 | -1): void }) {
  return <SidebarFindCounter count={usePdfSearchMode().count} step={step} />
}

/** What the PDF's sections' place says with no document, where the order puts them. */
function PdfSidebarEmpty({ text }: { text: string }) {
  const order = useSplitSectionOrder('pages')
  return (
    <p className="panel-empty" style={order === undefined ? undefined : { order }}>
      {text}
    </p>
  )
}
