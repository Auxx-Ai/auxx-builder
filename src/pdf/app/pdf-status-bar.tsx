import { ArrowLeft, ChevronLeft, ChevronRight, TableProperties } from 'lucide-react'
import { type ReactNode, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '../../ui/components/dropdown-menu'
import { DisabledReasonIcon } from '../../ui/disabled-reason-icon'
import { ShortcutKeys } from '../../shell/ui/menu-labels'
import { FrameStatusBar } from '../../shell/ui/app-frame'
import { usePhone } from '../../ui/lib/device-layout'
import { cn } from '../../ui/lib/utils'
import { SelectionMenu } from '../../ui/selection-menu'
import { SelectionFilterPopover } from '../../ui/selection-tree/filter-popover'
import { selectionTreeKinds } from '../../ui/selection-tree/model'
import type { SelectionTreeKind } from '../../ui/selection-tree/types'
import type { ActionCapability } from '../../editor/actions/action-capability'
import type { PdfBarCategory, PdfSelectionTreeRow } from '../selection-bar/resolve'
import { StatusBarItem, StatusBarText } from '../../shell/ui/status-bar'
import { WorkspaceLayoutMenu } from '../../shell/ui/workspace/workspace-layout-menu'
import type { WorkspaceOperations, WorkspaceState } from '../../shell/workspace/contracts'
import { BOARD_SAVE_LABELS, type BoardStatus, boardCountsText } from '../board/board-status'
import type { PdfPage } from '../model/document'
import { isTwoUpMode } from '../view/page-layout'
import { usePdfLiveZoom } from '../workspace/camera-store'
import { PDF_PAGE_MODES, type PdfPageMode } from '../workspace/contracts'
import { PdfHideIsolateControl, type PdfHideIsolateControlProps } from './pdf-hide-isolate-control'
import { PdfAutoSetupControl, type PdfAutoSetupControlProps } from './pdf-auto-setup-control'
import { VisualSearchStatusItem } from '../visual-search/status-item'
import {
  PdfVisualSearchChangesControl,
  type PdfVisualSearchChangesControlProps,
} from '../visual-search/changes-control'
import { PdfOcrStatusControl, type PdfOcrStatusControlProps } from '../ocr/ocr-status-control'
import {
  PdfRevealHiddenControl,
  type PdfRevealHiddenControlProps,
} from './pdf-reveal-hidden-control'
import {
  ProjectSheetsStatusControl,
  type ProjectSheetsStatusControlProps,
} from './project-sheets-status-control'
import {
  PDF_PAGE_MODE_LABELS,
  formatPagePosition,
  formatZoom,
  pageFromInput,
  pageIndexOf,
  type PdfDisplayUnits,
} from './format'

/**
 * The selection menu of the status bar: the selected markups by bar category, each a checkbox, then
 * Delete selected and Clear selection.
 */
export interface PdfStatusSelection {
  /** The selection's rows (`pdfSelectionTreeRows`), kinds in the filter's order. */
  rows: readonly PdfSelectionTreeRow[]
  /** Pre-built unified category entries (e.g. Common + kinds); when given, enables unified mode. */
  entries?: readonly SelectionTreeKind<PdfBarCategory>[]
  /** Active category focus when `entries` and `onChoose` are supplied. */
  value?: PdfBarCategory
  /** Focuses a category in the selection bar without changing selection. */
  onChoose?: (value: PdfBarCategory) => void
  /** Delete selected's capability, as the Delete action's disabled state. */
  deletion: ActionCapability
  onToggle: (ids: readonly string[], selected: boolean) => void
  /** Replaces the selection with just `ids` (hover "Only" action). */
  onOnly?: (ids: readonly string[]) => void
  onDelete?: () => void
  onClear: () => void
  /** Pre-highlights markup `id` while its row is hovered; null when it leaves. */
  onHover?: (id: string | null) => void
}

/** A tile of the bottom strip in the status bar's Tiles menu: a resolved View or Takeoff action. */
export interface PdfStatusBarTile {
  id: string
  label: string
  shortcut?: string
  checked?: boolean
  disabled?: boolean
  disabledReason?: string
  run: () => void
}

/** Zoom presets of the status bar's zoom menu, as shares of the actual size. */
export const PDF_ZOOM_PRESETS: readonly number[] = [0.25, 0.5, 0.75, 1, 1.5, 2, 4, 8]

export interface PdfStatusBarProps {
  /** The active tab's pages; empty with no document open. */
  pages: readonly PdfPage[]
  /**
   * The page position (Back, previous, the page, next); false: none, as on a board tab, which has
   * no pages. Default true.
   */
  pagePosition?: boolean
  /**
   * The active board tab's status: its item counts, or the selection's, in the middle and its save
   * state in a fixed-width item; the zoom menu's Fit page reads Fit board and Fit width is gone.
   * Absent or null: a PDF tab.
   */
  board?: BoardStatus | null
  pageId: string | null
  /** The active tab's page display mode and cover page (decision 21); null with no tab. */
  pageMode: PdfPageMode | null
  coverPage: boolean
  onPageMode: (mode: PdfPageMode) => void
  onCoverPage: (on: boolean) => void
  /** Markups selected in the active tab (shown in the middle when any). */
  selectionCount?: number
  /** The selection menu in place of the plain count (SP6); absent: the count as text. */
  selection?: PdfStatusSelection | null
  zoom: number | null
  /** The tab whose zoom is shown: read live while its view zooms; absent: `zoom`. */
  zoomPresentationId?: string | null
  units: PdfDisplayUnits
  workspace: { state: WorkspaceState; operations: WorkspaceOperations } | null
  /**
   * The Tiles menu beside the workspace layout, on the Markups List's icon and pressed while any
   * tile is open (no separate Markups List button): every tile of the bottom strip (View › Markups
   * List, Drawing index, Cost, Agent activity, Guide; Takeoff › Summary), checked while open, from
   * the same actions as the menus. Absent or empty: no menu.
   */
  tiles?: readonly PdfStatusBarTile[]
  /** The page field is open for typing (Go to page). */
  pageFieldOpen: boolean
  onPageFieldOpenChange: (open: boolean) => void
  onStep: (step: 'previous' | 'next') => void
  onGoToPage: (pageId: string) => void
  onZoom: (zoom: number) => void
  onFitPage: () => void
  onFitWidth: () => void
  onUnits: (units: PdfDisplayUnits) => void
  /**
   * The scale under the cursor, else the current page's (PDF-3 plan); a click opens Calibrate
   * (Choose a scale). Absent: no scale item.
   */
  scale?: PdfStatusScale | null
  /** A snapping notice of the running tool (a page too dense to snap to its drawing). */
  snapNotice?: string | null
  /**
   * The drawing index's analysis of the active PDF while it runs (progress in the status bar): its
   * text, and a click opens the Drawing index.
   */
  indexing?: { text: string; onClick: () => void } | null
  /** Back to where the last followed link was clicked; absent: no Back item. */
  back?: { disabled: boolean; onClick: () => void } | null
  /** The Getting started chip (`GettingStartedStatusChip`). */
  gettingStarted?: ReactNode
  /**
   * The search mode chip (`PdfFindStatusChip`), first in the middle; absent or null: search mode is
   * off.
   */
  find?: ReactNode
  /**
   * The chip of two linked tiles, "Synced by sheet" with its menu (issued-sets-and-synced-
   * scrolling.md; `ViewSyncStatusChip`); absent or null: no link.
   */
  viewSync?: ReactNode
  /**
   * The Hide/Isolate button of the active tab after the Tiles menu; absent or null: no button (no
   * PDF tab).
   */
  hideIsolate?: PdfHideIsolateControlProps | null
  /**
   * The Reveal Hidden lightbulb beside the Hide/Isolate button and the new-object notices; absent
   * or null: none.
   */
  revealHidden?: PdfRevealHiddenControlProps | null
  /**
   * Auto-setup from the drawing index after Reveal Hidden: shown on a PDF with pages; absent or
   * null: none.
   */
  autoSetup?: PdfAutoSetupControlProps | null
  /**
   * Saved Visual Searches' changes after Auto-setup: shown only with changes; absent or null: none.
   */
  visualSearch?: PdfVisualSearchChangesControlProps | null
  /**
   * Standalone local OCR banner and status control: shown when the active page needs OCR, has
   * cached OCR, is running OCR, or errored; absent or null: none.
   */
  ocr?: PdfOcrStatusControlProps | null
  /**
   * Reading a sheet the user hid on a project's sheets tab: "Hidden by you" in the middle, with
   * **Hide again** while it is shown for now (a link, the Drawing register or Go to sheet opened
   * it): back out of the scroll, on to the next shown sheet. Unhiding stays in the Sheets section.
   * Absent or null: no note.
   */
  hiddenSheet?: PdfStatusBarHiddenSheet | null
  /**
   * Paged modes' note of the hidden sheets after or before the row shown: "2 hidden after this
   * sheet" with **Show**, opening them in place. Absent or null: no note.
   */
  foldNote?: PdfStatusBarFoldNote | null
  /**
   * A project's sheets tab's store status (until October 23 the sheets bar's): one item for
   * conflicts, unreadable sheets, setup jobs and partial totals with Keep mine / Take theirs in its
   * popover, and the after-work's quiet line. Absent or null: none.
   */
  projectSheets?: ProjectSheetsStatusControlProps | null
}

/** The sheet in view is one the user hid. */
export interface PdfStatusBarHiddenSheet {
  number: string
  /** Back out of the scroll (its fold closes), on to the next shown sheet; null: no button. */
  onHideAgain: (() => void) | null
}

/** Paged modes' note of the hidden sheets next to the row shown. */
export interface PdfStatusBarFoldNote {
  /** "2 hidden after this sheet". */
  text: string
  /** Shows them in place for now. */
  onShow(): void
}

/**
 * The PDF app's status bar (plan, "Layout"): the page "3 / 24" with previous and next and a field
 * to type a page, the page mode (decision 21; built as the design app's view switch: the name of
 * the mode opening a menu above it), the workspace layout, the Tiles menu (on the Markups List
 * icon), the zoom with its presets, and the units, the selection count and the scale under the
 * cursor. On a board tab the zoom, the board's counts or selection, the units, the save state and
 * the workspace layout. On a project's sheets tab, the hidden sheet being read and paged modes'
 * hidden sheets beside the row (in the sheets bar they covered the toolbar's tools), and the
 * project store's status (conflicts, unreadable sheets, setup jobs, partial totals, the
 * after-work's line).
 */
export function PdfStatusBar({
  pages,
  pagePosition = true,
  board = null,
  pageId,
  pageMode,
  coverPage,
  onPageMode,
  onCoverPage,
  zoom,
  zoomPresentationId = null,
  units,
  workspace,
  tiles = [],
  pageFieldOpen,
  onPageFieldOpenChange,
  onStep,
  onGoToPage,
  onZoom,
  onFitPage,
  onFitWidth,
  onUnits,
  selectionCount = 0,
  selection,
  scale = null,
  snapNotice = null,
  indexing = null,
  back = null,
  gettingStarted = null,
  find = null,
  viewSync = null,
  hideIsolate = null,
  revealHidden = null,
  autoSetup = null,
  visualSearch = null,
  ocr = null,
  hiddenSheet = null,
  foldNote = null,
  projectSheets = null,
}: PdfStatusBarProps) {
  const hasPages = pages.length > 0
  const index = pageIndexOf(pages, pageId)
  // A phone turns pages on its canvas bar (`pdf-touch-toolbar.tsx`).
  const phone = usePhone()
  return (
    <FrameStatusBar
      start={
        <>
          {pagePosition && (
            <>
              {back && hasPages && (
                <StatusBarItem
                  aria-label="Back"
                  data-testid="status-link-back"
                  tooltip={
                    back.disabled
                      ? 'Back: no followed link to go back from'
                      : 'Back to the link (Alt ←)'
                  }
                  disabled={back.disabled}
                  onClick={back.onClick}
                >
                  <ArrowLeft aria-hidden="true" />
                </StatusBarItem>
              )}
              {!phone && (
                <>
                  <StatusBarItem
                    aria-label="Previous page"
                    tooltip="Previous page (←, Page Up)"
                    disabled={!hasPages || index === null || index <= 0}
                    onClick={() => onStep('previous')}
                  >
                    <ChevronLeft aria-hidden="true" />
                  </StatusBarItem>
                  {pageFieldOpen && hasPages ? (
                    <PageField
                      pages={pages}
                      pageId={pageId}
                      onGoToPage={(id) => {
                        onGoToPage(id)
                        onPageFieldOpenChange(false)
                      }}
                      onClose={() => onPageFieldOpenChange(false)}
                    />
                  ) : (
                    <StatusBarItem
                      aria-label="Page"
                      data-testid="status-page"
                      tooltip="Go to page (GP)"
                      disabled={!hasPages}
                      onClick={() => onPageFieldOpenChange(true)}
                    >
                      <span className="tabular-nums">
                        {hasPages ? formatPagePosition(pages, pageId) : 'No pages'}
                      </span>
                    </StatusBarItem>
                  )}
                  <StatusBarItem
                    aria-label="Next page"
                    tooltip="Next page (→, Page Down)"
                    disabled={!hasPages || index === null || index >= pages.length - 1}
                    onClick={() => onStep('next')}
                  >
                    <ChevronRight aria-hidden="true" />
                  </StatusBarItem>
                </>
              )}
            </>
          )}
          {pageMode !== null && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <StatusBarItem aria-label="Page mode" data-testid="status-page-mode">
                  {PDF_PAGE_MODE_LABELS[pageMode]}
                </StatusBarItem>
              </DropdownMenuTrigger>
              <DropdownMenuContent side="top" align="start" className="min-w-48">
                <DropdownMenuRadioGroup
                  value={pageMode}
                  onValueChange={(value) => onPageMode(value as PdfPageMode)}
                >
                  {PDF_PAGE_MODES.map((mode) => (
                    <DropdownMenuRadioItem key={mode} value={mode}>
                      {PDF_PAGE_MODE_LABELS[mode]}
                    </DropdownMenuRadioItem>
                  ))}
                </DropdownMenuRadioGroup>
                <DropdownMenuSeparator />
                <DropdownMenuCheckboxItem
                  checked={coverPage}
                  disabled={!isTwoUpMode(pageMode)}
                  onCheckedChange={(checked) => onCoverPage(checked === true)}
                >
                  Show cover page
                </DropdownMenuCheckboxItem>
              </DropdownMenuContent>
            </DropdownMenu>
          )}
          {workspace && (
            <WorkspaceLayoutMenu state={workspace.state} operations={workspace.operations} />
          )}
          {tiles.length > 0 && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <StatusBarItem
                  aria-label="Tiles under the pages"
                  title="Tiles under the pages"
                  data-testid="status-tiles"
                  aria-pressed={tiles.some((tile) => tile.checked)}
                  className={cn(
                    tiles.some((tile) => tile.checked) && 'bg-accent text-accent-foreground',
                  )}
                >
                  <TableProperties aria-hidden="true" />
                </StatusBarItem>
              </DropdownMenuTrigger>
              <DropdownMenuContent side="top" align="start" className="min-w-56">
                {tiles.map((tile) => (
                  <DropdownMenuCheckboxItem
                    key={tile.id}
                    checked={!!tile.checked}
                    disabled={tile.disabled}
                    data-status-tile={tile.id}
                    onCheckedChange={tile.run}
                  >
                    {/* The label takes the free space, so the keys line up before the checks. */}
                    <span className="flex min-w-0 flex-1 items-center gap-2">
                      <span className="min-w-0">{tile.label}</span>
                      <DisabledReasonIcon
                        reason={tile.disabled ? tile.disabledReason : undefined}
                      />
                    </span>
                    {tile.shortcut && <ShortcutKeys shortcut={tile.shortcut} className="ml-0" />}
                  </DropdownMenuCheckboxItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
          {hideIsolate && hasPages && <PdfHideIsolateControl {...hideIsolate} />}
          {revealHidden && hasPages && <PdfRevealHiddenControl {...revealHidden} />}
          {autoSetup && hasPages && <PdfAutoSetupControl {...autoSetup} />}
          {visualSearch && hasPages && <PdfVisualSearchChangesControl {...visualSearch} />}
          {ocr && hasPages && <PdfOcrStatusControl {...ocr} />}
        </>
      }
      middle={
        find ||
        snapNotice ||
        selectionCount > 0 ||
        indexing ||
        board ||
        hiddenSheet ||
        foldNote ||
        projectSheets ? (
          <>
            {find}
            {projectSheets && <ProjectSheetsStatusControl {...projectSheets} />}
            {hiddenSheet && (
              <span
                className="flex min-w-0 items-stretch border-l border-border"
                data-project-sheets-hidden={hiddenSheet.number}
              >
                <StatusBarText className="text-muted-foreground">Hidden by you</StatusBarText>
                {hiddenSheet.onHideAgain && (
                  <StatusBarItem
                    tooltip="Leave this sheet out of the scroll again and read the next one"
                    onClick={hiddenSheet.onHideAgain}
                  >
                    Hide again
                  </StatusBarItem>
                )}
              </span>
            )}
            {foldNote && (
              <span
                className="flex min-w-0 items-stretch border-l border-border"
                data-project-sheets-fold-note=""
              >
                <StatusBarText className="text-muted-foreground">{foldNote.text}</StatusBarText>
                <StatusBarItem tooltip="Show them here for now" onClick={foldNote.onShow}>
                  Show
                </StatusBarItem>
              </span>
            )}
            {indexing && (
              <StatusBarItem
                aria-label="Drawing index progress"
                data-testid="status-drawing-index"
                tooltip="The drawing index reads the sheets. Click to open the Drawing index (DX)."
                onClick={indexing.onClick}
              >
                <span className="tabular-nums">{indexing.text}</span>
              </StatusBarItem>
            )}
            {snapNotice && (
              <StatusBarText data-testid="status-snap-notice">{snapNotice}</StatusBarText>
            )}
            {board ? (
              <StatusBarText
                data-testid="status-board-counts"
                data-selected={board.selected > 0 || undefined}
              >
                <span className="tabular-nums">
                  {boardCountsText(board.counts, board.selected)}
                </span>
              </StatusBarText>
            ) : (
              selectionCount > 0 &&
              (selection?.rows.length ? (
                <span className="flex min-w-0 items-stretch" data-testid="status-selection">
                  <PdfSelectionMenu {...selection} />
                </span>
              ) : (
                <StatusBarText data-testid="status-selection">
                  {selectionCount === 1
                    ? '1 markup selected'
                    : `${selectionCount} markups selected`}
                </StatusBarText>
              ))
            )}
            {!board && selection && <PdfSelectionFilterPopover {...selection} />}
          </>
        ) : null
      }
      end={
        <>
          {/* A Visual Search across the set, while it runs. */}
          <VisualSearchStatusItem />
          {viewSync}
          {gettingStarted}
          {board && (
            // Fixed width (BW5): the change to "Saving…" and back never shifts the items beside it.
            <StatusBarText
              data-testid="status-board-save"
              data-board-save={board.save.state}
              title={board.save.message ?? BOARD_SAVE_LABELS[board.save.state]}
              className={cn(
                'w-[5.5rem] justify-center',
                (board.save.state === 'failed' || board.save.state === 'conflict') &&
                  'text-destructive',
              )}
            >
              <span className="truncate">{BOARD_SAVE_LABELS[board.save.state]}</span>
            </StatusBarText>
          )}
          {scale && <StatusScale scale={scale} />}
          {zoom === null ? (
            <StatusBarText>–</StatusBarText>
          ) : (
            <ZoomMenu
              zoom={zoom}
              presentationId={zoomPresentationId}
              board={!!board}
              onZoom={onZoom}
              onFitPage={onFitPage}
              onFitWidth={onFitWidth}
            />
          )}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <StatusBarItem aria-label="Units" data-testid="status-units">
                {units === 'mm' ? 'Millimeters' : 'Inches'}
              </StatusBarItem>
            </DropdownMenuTrigger>
            <DropdownMenuContent side="top" align="end" className="min-w-36">
              <DropdownMenuRadioGroup
                value={units}
                onValueChange={(value) => onUnits(value as PdfDisplayUnits)}
              >
                <DropdownMenuRadioItem value="mm">Millimeters</DropdownMenuRadioItem>
                <DropdownMenuRadioItem value="in">Inches</DropdownMenuRadioItem>
              </DropdownMenuRadioGroup>
            </DropdownMenuContent>
          </DropdownMenu>
        </>
      }
    />
  )
}

/** `SelectionMenu` over the PDF selection's rows: kinds are the bar's categories. */
function PdfSelectionMenu({
  rows,
  entries,
  value,
  onChoose,
  onOnly,
  ...actions
}: PdfStatusSelection) {
  const ids = useMemo(() => rows.map((row) => row.id), [rows])
  const byId = useMemo(() => new Map(rows.map((row) => [row.id, row])), [rows])
  const handleOnly =
    onOnly ??
    ((keep: readonly string[]) => {
      const keepSet = new Set(keep)
      const drop = ids.filter((id) => !keepSet.has(id))
      if (keep.length) actions.onToggle(keep, true)
      if (drop.length) actions.onToggle(drop, false)
    })
  return (
    <SelectionMenu
      ids={ids}
      summary={rows.length === 1 ? '1 markup selected' : `${rows.length} markups selected`}
      entries={entries}
      value={value}
      onChoose={onChoose}
      label={(id) => byId.get(id)?.label ?? id}
      kindLabel={(id) => byId.get(id)?.kind ?? ''}
      typeLabel={(id) => byId.get(id)?.group}
      onOnly={handleOnly}
      {...actions}
    />
  )
}

/** Mounted unconditionally whenever a PDF is open so unchecking `All` never closes the popover. */
function PdfSelectionFilterPopover({
  rows,
  entries,
  value,
  onChoose,
  onOnly,
  ...actions
}: PdfStatusSelection) {
  const ids = useMemo(() => rows.map((row) => row.id), [rows])
  const byId = useMemo(() => new Map(rows.map((row) => [row.id, row])), [rows])
  const kinds = useMemo(
    () =>
      entries ??
      selectionTreeKinds(ids, {
        label: (id) => byId.get(id)?.label ?? id,
        kindLabel: (id) => byId.get(id)?.kind ?? '',
        typeLabel: (id) => byId.get(id)?.group,
      }),
    [entries, ids, byId],
  )
  const handleOnly =
    onOnly ??
    ((keep: readonly string[]) => {
      const keepSet = new Set(keep)
      const drop = ids.filter((id) => !keepSet.has(id))
      if (keep.length) actions.onToggle(keep, true)
      if (drop.length) actions.onToggle(drop, false)
    })
  return (
    <SelectionFilterPopover
      scope="pdf"
      ids={ids}
      kinds={kinds}
      value={value}
      onChoose={onChoose ? (next) => onChoose(next as PdfBarCategory) : undefined}
      onToggle={actions.onToggle}
      onOnly={handleOnly}
      onHover={actions.onHover}
      deletion={actions.deletion}
      onDelete={actions.onDelete}
      onClear={actions.onClear}
    />
  )
}

/** The page typed by number or label; Enter goes there, Escape or leaving the field closes it. */
function PageField({
  pages,
  pageId,
  onGoToPage,
  onClose,
}: {
  pages: readonly PdfPage[]
  pageId: string | null
  onGoToPage: (pageId: string) => void
  onClose: () => void
}) {
  const index = pageIndexOf(pages, pageId)
  const [text, setText] = useState(index === null ? '' : pages[index].label)
  const [error, setError] = useState<string | null>(null)
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => {
    input.current?.focus()
    input.current?.select()
  }, [])
  return (
    <span className="status-bar-item gap-1">
      <input
        ref={input}
        aria-label="Go to page"
        aria-invalid={!!error}
        title={error ?? `Page number or label, 1 to ${pages.length}`}
        className="h-5 w-16 rounded-sm border border-primary-200 bg-background px-1 text-[11px] tabular-nums outline-none focus-visible:border-ring aria-invalid:border-destructive"
        value={text}
        onChange={(event) => {
          setText(event.target.value)
          setError(null)
        }}
        onBlur={onClose}
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            event.preventDefault()
            event.stopPropagation()
            onClose()
          } else if (event.key === 'Enter') {
            event.preventDefault()
            const page = pageFromInput(pages, text)
            if (page) onGoToPage(page.id)
            else setError(`No page ${text.trim() || 'given'}`)
          }
        }}
      />
      <span className="tabular-nums">/ {pages.length}</span>
    </span>
  )
}

/** The zoom with its presets; the tab's live zoom while its view zooms. */
function ZoomMenu({
  zoom: saved,
  presentationId,
  board,
  onZoom,
  onFitPage,
  onFitWidth,
}: {
  zoom: number
  presentationId: string | null
  /** A board tab: Fit board, no Fit width (BW4, Q5). */
  board: boolean
} & Pick<PdfStatusBarProps, 'onZoom' | 'onFitPage' | 'onFitWidth'>) {
  const zoom = usePdfLiveZoom(presentationId, saved)
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <StatusBarItem aria-label="Zoom" data-testid="status-zoom">
          <span className="tabular-nums">{formatZoom(zoom)}</span>
        </StatusBarItem>
      </DropdownMenuTrigger>
      <DropdownMenuContent side="top" align="end" className="min-w-36">
        <DropdownMenuItem onSelect={onFitPage}>{board ? 'Fit board' : 'Fit page'}</DropdownMenuItem>
        {!board && <DropdownMenuItem onSelect={onFitWidth}>Fit width</DropdownMenuItem>}
        <DropdownMenuSeparator />
        {PDF_ZOOM_PRESETS.map((preset) => (
          <DropdownMenuItem
            key={preset}
            selected={Math.abs(preset - zoom) < 1e-6}
            onSelect={() => onZoom(preset)}
          >
            {formatZoom(preset)}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** Static readouts and a pointer-driven readout use the same status item. */
export type PdfStatusScale = { onClick(): void } & (
  | { text: string }
  | { readText(): string; subscribe(listener: () => void): () => void }
)

const noScaleSubscription = () => () => {}
function StatusScale({ scale }: { scale: PdfStatusScale }) {
  const read = 'readText' in scale ? scale.readText : () => scale.text
  const subscribe = 'subscribe' in scale ? scale.subscribe : noScaleSubscription
  const text = useSyncExternalStore(subscribe, read, read)
  return (
    <StatusBarItem
      aria-label="Scale"
      data-testid="status-scale"
      tooltip="The scale under the cursor. Click to calibrate (CA draws two points)."
      onClick={scale.onClick}
    >
      <span className="tabular-nums">{text}</span>
    </StatusBarItem>
  )
}
