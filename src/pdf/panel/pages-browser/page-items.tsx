/**
 * A page or sheet of the pages browser (`./use-pages-browser.tsx`): a row in Compact list and List,
 * a tile in Icons (item views plan), one presentation's thumbnail with the page's tags and marks,
 * and its label in edit. Moved out of the Pages section so the section and a tile's sheet bar draw
 * the same rows.
 */
import { useTileWindow } from '../../../app-windows/tile-window-context'
import { EyeOff, FileText } from 'lucide-react'
import { SidebarIcon } from '../../../ui/icons/sidebar-icon'
import {
  createContext,
  memo,
  type MouseEvent,
  type ReactNode,
  type RefObject,
  useContext,
} from 'react'
import { ItemTile, ItemTileBar, TileBadge } from '../../../ui/components/item-tile'
import type {
  ItemBarFlow,
  ItemViewMode,
  ItemViewSize,
} from '../../../ui/components/item-view-model'
import { AutosizeInput } from '../../../ui/components/autosize-input'
import { type RowCheckModifiers, RowHoverActions, TreeRow } from '../../../ui/components/tree-row'
import { cn } from '../../../ui/lib/utils'
import { useCommittedText } from '../../../ui/use-committed-text'
import { sheetFilePageOf } from '../../../persistence/sheet-file-ref'
import { RowContextMenu, RowMenu, RowMenuItem, RowMenuRename } from '../../../ui/row-menu'
import type { PdfPagesSource } from '../../app/ports'
import type { MarkupBatchDrawer } from '../../markups/render/markup-batch-drawing'
import { samePageItemProps } from './same-page-item-props'
import type { PdfPage } from '../../model/document'
import { pageIssueText } from '../../model/page-versions'
import type { PdfMarkup } from '../../model/markup'
import type { PlacedFormDraw } from '../../forms/appearance-paint'
import { Count, countText } from '../count'
import { PageThumbnail } from '../page-thumbnail'
import type { PageRow } from '../panel-model'
import { NO_TAKEOFF_TAG } from '../pages-without-takeoff'
import { thumbnailEdgeFor } from '../reader-data'
import type { SheetCard } from '../sheets-section/model'
import {
  EarlierRevisionRow,
  EarlierRevisionsButton,
  EarlierRevisionsMenuItem,
  type EarlierRevisions,
  SheetMarks,
  SheetIndexBadge,
  SheetRowLabel,
  useSheetIndexState,
  UnhideSheetButton,
} from '../sheets-section/sheet-rows'
import type { SheetRowMarks } from '../sheets-section/marks'

/** What a row's thumbnail draws: `thumbnailSource`, and the presentation's layers. */
interface PagePicture {
  reader: PdfPagesSource['reader']
  sourceIndex: number
  fileKey: string | null
  layerVisibility: PdfPagesSource['presentation']['layerVisibility']
}

/**
 * The reader and page a thumbnail draws: the store's content of the page, else the shared reader.
 * A project sheet's page also names its sheet file, whose stored picture draws it while the file
 * is not open (only the files near the page in view are).
 */
export function thumbnailSource(
  props: Pick<PdfPagesSource, 'reader' | 'contentOf'>,
  page: { id: string; sourceIndex: number },
): { reader: PdfPagesSource['reader']; sourceIndex: number; fileKey: string | null } {
  if (!props.contentOf)
    return { reader: props.reader, sourceIndex: page.sourceIndex, fileKey: null }
  const content = props.contentOf(page.id)
  const file = sheetFilePageOf(page.id)
  const fileKey = file?.sha256 ?? null
  return content
    ? { reader: content.reader, sourceIndex: content.sourceIndex, fileKey }
    : { reader: null, sourceIndex: file?.sourceIndex ?? page.sourceIndex, fileKey }
}

/**
 * A row of the Pages section: a page; on a project's sheets tab a sheet at its current revision,
 * or (`sheet.current` false) one of its earlier revisions under it.
 */
export type PageItem = PageRow & { sheet?: SheetCard }

export type ThumbnailSize = ItemViewSize

export const THUMBNAIL_BOX: Record<ThumbnailSize, string> = {
  tiny: 'h-8 w-7',
  small: 'h-12 w-10',
  medium: 'h-16 w-14',
  large: 'h-24 w-20',
}

/** A row in a sheet bar (SHB13): its thumbnail's box, from `ItemViewRenderContext`, CSS px. */
export interface PageRowBar {
  boxPx: number
  boxHeightPx: number
}

/** The tag after a page's label: its page scale, or a gray "No scale". */
function PageScaleTag({ tag }: { tag: { short: string; full: string } | null }) {
  return (
    <span
      data-pdf-page-scale={tag ? tag.full : 'none'}
      title={tag ? `Page scale ${tag.full}` : 'This page has no page scale'}
      className={cn(
        'shrink-0 rounded px-1 text-[10px] leading-4',
        tag ? 'bg-accent text-foreground' : 'text-muted-foreground',
      )}
    >
      {tag ? tag.short : 'No scale'}
    </span>
  )
}

/** The mark of a page without takeoff: a gray "No takeoff" after the label. */
function NoTakeoffTag({ title }: { title: string }) {
  return (
    <span
      data-pdf-page-no-takeoff
      title={title}
      className="shrink-0 rounded px-1 text-[10px] leading-4 text-muted-foreground"
    >
      {NO_TAKEOFF_TAG}
    </span>
  )
}

/**
 * A page's label being renamed: the autosizing name field of the app bar (the document name), in
 * the row. Enter or leaving the field saves, Escape keeps the label; a refused label stays in the
 * field, marked invalid with the reason as its tooltip, until it is changed or Escape.
 */
function PageLabelInput({
  label,
  onRename,
  onDone,
}: {
  label: string
  onRename: (label: string) => string | null
  onDone: () => void
}) {
  const field = useCommittedText({
    value: label,
    apply: (text) => {
      const next = text.trim()
      if (!next || next === label) return null
      return onRename(next)
    },
    enter: { preventDefault: true, commit: false, blur: true },
    escape: { preventDefault: true, stopPropagation: true },
    ignoreComposing: true,
    clearErrorOnChange: true,
  })
  const { error } = field
  return (
    <AutosizeInput
      autoFocus
      data-pdf-page-rename
      aria-label={`Rename page ${label}`}
      aria-invalid={!!error}
      title={error ?? undefined}
      value={field.inputProps.value}
      minWidth={24}
      maxWidth={200}
      className="-mx-1 min-w-0 max-w-full"
      wrapperStyle={{ position: 'relative', minWidth: 0 }}
      inputClassName="h-5 max-w-full rounded bg-transparent px-1 text-sm outline-none hover:bg-accent focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring aria-invalid:ring-1 aria-invalid:ring-destructive"
      onFocus={(event) => event.target.select()}
      onClick={(event) => event.stopPropagation()}
      onDoubleClick={(event) => event.stopPropagation()}
      onChange={field.inputProps.onChange}
      onBlur={(event) => {
        const to = event.relatedTarget as Element | null
        // The row menu's Rename: the closing menu hands focus back to its button once.
        if (to?.matches?.('[aria-haspopup="menu"]')) {
          event.target.focus()
          return
        }
        field.inputProps.onBlur()
        if (!field.error) onDone()
      }}
      onKeyDown={(event) => {
        event.stopPropagation()
        if (event.key === 'Escape') {
          field.inputProps.onKeyDown(event)
          onDone()
          return
        }
        field.inputProps.onKeyDown(event)
      }}
    />
  )
}

function PageRowItem({
  row,
  current,
  picture,
  onGoToPage,
  page,
  markups,
  headerFooters,
  formDraws,
  drawMarkup,
  thumbnails,
  size,
  bar,
  selected,
  selecting,
  renaming,
  onStartRename,
  onRename,
  onRenameDone,
  onClick,
  onCheck,
  menuItems,
  scaleTag,
  noTakeoff,
  sheet,
  renamable = true,
  earlier,
  sheetMarks,
  isNew = false,
  onUnhide,
}: {
  row: PageRow
  /** The page being read. */
  current: boolean
  picture: PagePicture
  onGoToPage: () => void
  /** The row's page (absent for a moment while the document changes). */
  page: PdfPage | undefined
  /** The page's markups on shown layers, in draw order. */
  markups: readonly PdfMarkup[] | undefined
  drawMarkup: MarkupBatchDrawer
  /** The page's headers and footers. */
  headerFooters?: readonly PdfMarkup[]
  /** The page's owned form fields (FA18). */
  formDraws?: readonly PlacedFormDraw[] | undefined
  /** Thumbnails shown (the Pages menu's Show thumbnails); off, a page icon and the label. */
  thumbnails: boolean
  size: ThumbnailSize
  /** The row stands in a sheet bar, its thumbnail no taller than the bar's line. */
  bar?: PageRowBar
  selected: boolean
  selecting: boolean
  /** This page's label is being renamed. */
  renaming: boolean
  /** Starts renaming; absent: the label cannot be renamed here (no command runner). */
  onStartRename?: () => void
  onRename: (label: string) => string | null
  onRenameDone: () => void
  onClick: (event: MouseEvent) => void
  onCheck: (checked: boolean, modifiers: RowCheckModifiers) => void
  /** The page operations in the row menu (on the selection when this row is selected). */
  menuItems?: ReactNode
  /** The page's scale tag (`pageScaleTag`); undefined: no tag shown. */
  scaleTag?: { short: string; full: string } | null
  /** The page holds no takeoff of the active condition: the mark's tooltip. */
  noTakeoff?: string
  /** A project's sheet at its current revision (the Sheets section): number, title, revision. */
  sheet?: SheetCard
  /** Rename is offered (not on a project's sheets, whose labels are their numbers). */
  renamable?: boolean
  /** The sheet's earlier revisions: shown under it or not, and the toggle ("n earlier"). */
  earlier?: EarlierRevisions
  /** The sheet's bulletin marks: its badge, narrative line and note. */
  sheetMarks?: SheetRowMarks
  /** The sheet carries the New mark. */
  isNew?: boolean
  /** A hidden sheet shown (HS7): the hover Unhide before the row's ⋯. */
  onUnhide?: () => void
}) {
  const numbered = !sheet && row.label !== String(row.number)
  const thumbnail = thumbnails && page && (
    <PageThumbnail
      {...picture}
      page={page}
      markups={markups}
      drawMarkup={drawMarkup}
      {...(headerFooters ? { headerFooters } : {})}
      {...(formDraws ? { formDraws } : {})}
      current={current}
      className={bar ? '' : THUMBNAIL_BOX[size]}
      {...(bar ? { style: { width: bar.boxPx, height: bar.boxHeightPx } } : {})}
    />
  )
  // One list of entries, two triggers: the row's three-dot menu and a right-click on the row.
  const menu = (
    <>
      <RowMenuItem onSelect={onGoToPage}>
        <FileText />
        {sheet ? 'Go to sheet' : 'Go to page'}
      </RowMenuItem>
      {renamable && (
        <RowMenuRename
          disabledReason={onStartRename ? undefined : 'Pages cannot be renamed here.'}
          onSelect={() => onStartRename?.()}
        />
      )}
      {earlier && <EarlierRevisionsMenuItem earlier={earlier} />}
      {menuItems}
    </>
  )
  const tags = (
    <>
      {scaleTag !== undefined && <PageScaleTag tag={scaleTag} />}
      {noTakeoff && <NoTakeoffTag title={noTakeoff} />}
    </>
  )
  return (
    <RowContextMenu items={menu}>
      <TreeRow
        compact
        expandId={earlier && sheet ? sheet.sheetId : undefined}
        icon={
          thumbnails ? undefined : sheet?.hidden ? (
            // A hidden sheet shown (HS7), as switched-off guide entries.
            <EyeOff aria-label="Hidden by you" data-current={current || undefined} />
          ) : (
            <span data-current={current || undefined} className="inline-flex shrink-0">
              <SidebarIcon id="doc-sheet" />
            </span>
          )
        }
        active={selected}
        selectable
        selecting={selecting}
        selected={selected}
        selectionLabel={`Select page ${row.label}`}
        onSelectChange={onCheck}
        ariaLabel={sheet ? `Sheet ${sheet.number}` : `Page ${row.label}`}
        description={current ? (sheet ? 'The sheet being read' : 'The page being read') : undefined}
        onClick={onClick}
        titleContent={
          renaming && (
            <span
              className={cn('flex items-center gap-2', !bar && 'py-1')}
              data-pdf-page-row={row.pageId}
            >
              {thumbnail}
              <PageLabelInput label={row.label} onRename={onRename} onDone={onRenameDone} />
            </span>
          )
        }
        label={
          sheet ? (
            <SheetRowLabel
              row={row}
              sheet={sheet}
              thumbnail={thumbnail}
              twoLines={thumbnails}
              tags={tags}
              {...(sheetMarks ? { marks: sheetMarks } : {})}
              isNew={isNew}
            />
          ) : (
            <span
              className="flex items-center gap-2"
              data-pdf-page-row={row.pageId}
              data-list-drag-target
            >
              {thumbnail}
              <span
                className="truncate"
                data-pdf-page-label
                title={onStartRename ? 'Double-click to rename' : undefined}
                onDoubleClick={onStartRename}
              >
                {row.label}
              </span>
              {page?.issue && (
                // The issue the page came with.
                <span
                  className="truncate text-xs text-muted-foreground"
                  data-pdf-page-issue
                  title={`Came with ${pageIssueText(page.issue)}`}
                >
                  {page.issue.name}
                </span>
              )}
              {tags}
            </span>
          )
        }
        secondary={
          numbered ? (
            <Count value={row.number} title={`Page ${row.number} of the PDF`} />
          ) : undefined
        }
        trailing={
          <>
            {/* ⋯ floats over what stands before it: Unhide goes with it, "n earlier" after it. */}
            <RowHoverActions>
              {onUnhide && (
                <UnhideSheetButton number={sheet?.number ?? row.label} onUnhide={onUnhide} />
              )}
              <RowMenu label={`Page actions ${row.label}`}>{menu}</RowMenu>
            </RowHoverActions>
            {earlier && (
              <EarlierRevisionsButton earlier={earlier} number={sheet?.number ?? row.label} />
            )}
          </>
        }
      />
    </RowContextMenu>
  )
}

/**
 * A page as a tile of the Pages section in Icons (item views plan, "The icon tile"): the page
 * fitted in the tile's box, its label as the caption, the page number top-left when the label
 * differs, the scale chip bottom-left (none without a scale, V3), the row's menu on ⋯ and a
 * right-click, a double-click on the caption to rename.
 */
function PageTileItem({
  row,
  current,
  picture,
  onGoToPage,
  page,
  markups,
  headerFooters,
  formDraws,
  drawMarkup,
  boxPx,
  selected,
  selecting,
  renaming,
  onStartRename,
  onRename,
  onRenameDone,
  onClick,
  onCheck,
  menuItems,
  scaleChip,
  noTakeoff,
  sheet,
  renamable = true,
  earlier,
  sheetMarks,
  isNew = false,
  onUnhide,
  noRevision = false,
}: {
  row: PageRow
  current: boolean
  picture: PagePicture
  onGoToPage: () => void
  page: PdfPage | undefined
  markups: readonly PdfMarkup[] | undefined
  drawMarkup: MarkupBatchDrawer
  headerFooters?: readonly PdfMarkup[]
  formDraws?: readonly PlacedFormDraw[] | undefined
  boxPx: number
  selected: boolean
  selecting: boolean
  renaming: boolean
  onStartRename?: () => void
  onRename: (label: string) => string | null
  onRenameDone: () => void
  onClick: (event: MouseEvent) => void
  onCheck: (checked: boolean, modifiers: RowCheckModifiers) => void
  menuItems?: ReactNode
  /** The chip (`pageScaleChip`); null: no scale; undefined: scales not shown here. */
  scaleChip?: { text: string; title: string } | null
  /** The page holds no takeoff of the active condition: the mark's tooltip. */
  noTakeoff?: string
  /** A project's sheet (the Sheets section): the tile carries its number and revision. */
  sheet?: SheetCard
  renamable?: boolean
  earlier?: EarlierRevisions
  sheetMarks?: SheetRowMarks
  isNew?: boolean
  onUnhide?: () => void
  /** No revision on the picture: a Tiny tile in a sheet bar has no room for it (the tooltip says). */
  noRevision?: boolean
}) {
  const bar = useContext(ItemTileBar)
  const numbered = !sheet && row.label !== String(row.number)
  const hidden = !!sheet?.hidden
  const revision = noRevision ? null : sheet?.revisionLabel
  // A sheet not indexed yet keeps the badge corner.
  const indexState = useSheetIndexState(sheet?.current ? sheet.sha256 : null)
  const menu = (
    <>
      <RowMenuItem onSelect={onGoToPage}>
        <FileText />
        {sheet ? 'Go to sheet' : 'Go to page'}
      </RowMenuItem>
      {renamable && (
        <RowMenuRename
          disabledReason={onStartRename ? undefined : 'Pages cannot be renamed here.'}
          onSelect={() => onStartRename?.()}
        />
      )}
      {earlier && <EarlierRevisionsMenuItem earlier={earlier} />}
      {menuItems}
    </>
  )
  const tile = useTileWindow()
  const pixelRatio = typeof window === 'undefined' ? 1 : tile.window.devicePixelRatio || 1
  const tooltip = [
    sheet
      ? [sheet.number, sheet.title, sheet.revisionLabel].filter(Boolean).join(' · ')
      : row.label,
    sheet?.issueName ? `Came with ${sheet.issueName}` : null,
    hidden ? 'Hidden by you' : null,
    sheetMarks?.badge ?? null,
    isNew ? 'New: not opened since this revision arrived' : null,
    sheetMarks?.narrative ?? null,
    sheetMarks?.note ?? null,
    earlier ? countText(earlier.count, 'earlier revision', 'earlier revisions') : null,
    numbered ? `Page ${row.number} of the PDF` : null,
    scaleChip?.title ?? null,
    noTakeoff ?? null,
    onStartRename && renamable ? 'Double-click the label to rename' : null,
  ]
    .filter(Boolean)
    .join('\n')
  return (
    <RowContextMenu items={menu}>
      <span
        data-pdf-page-row={row.pageId}
        {...(sheet ? { 'data-sheet-row': sheet.number } : {})}
        {...(hidden ? { 'data-sheet-hidden': true } : {})}
        className={cn('block', hidden && 'text-muted-foreground')}
      >
        <ItemTile
          picture={
            page && (
              <PageThumbnail
                {...picture}
                page={page}
                markups={markups}
                drawMarkup={drawMarkup}
                {...(headerFooters ? { headerFooters } : {})}
                {...(formDraws ? { formDraws } : {})}
                current={false}
                variant="fit"
                staticImage={!!bar}
                edgePx={thumbnailEdgeFor(boxPx, pixelRatio)}
                className={cn('size-full', hidden && 'opacity-50')}
              />
            )
          }
          boxPx={boxPx}
          caption={sheet ? sheet.number : row.label}
          captionContent={
            renaming && (
              <span className="flex justify-center">
                <PageLabelInput label={row.label} onRename={onRename} onDone={onRenameDone} />
              </span>
            )
          }
          captionProps={{ 'data-pdf-page-label': true }}
          tooltip={tooltip}
          badges={{
            topLeft: sheet
              ? (hidden || revision || sheetMarks?.badge || isNew || indexState) && (
                  <span className="flex min-w-0 items-center gap-0.5">
                    {hidden && (
                      <TileBadge data-sheet-hidden-badge>
                        <EyeOff className="size-3" aria-label="Hidden by you" />
                      </TileBadge>
                    )}
                    {revision && <TileBadge data-sheet-revision>{revision}</TileBadge>}
                    <span
                      className="flex min-w-0 items-center gap-0.5 empty:hidden"
                      data-sheet-marks
                    >
                      <SheetMarks marks={sheetMarks} isNew={isNew} compact />
                      <SheetIndexBadge sha256={sheet.current ? sheet.sha256 : null} compact />
                    </span>
                  </span>
                )
              : numbered && <TileBadge data-pdf-page-number>{row.number}</TileBadge>,
            bottomLeft: (scaleChip || noTakeoff) && (
              <span className="flex min-w-0 gap-0.5">
                {scaleChip && (
                  <TileBadge data-pdf-page-scale-chip={scaleChip.title}>{scaleChip.text}</TileBadge>
                )}
                {noTakeoff && <TileBadge data-pdf-page-no-takeoff>{NO_TAKEOFF_TAG}</TileBadge>}
              </span>
            ),
          }}
          menu={
            onUnhide ? (
              <span className="flex items-center gap-0.5">
                <UnhideSheetButton number={sheet?.number ?? row.label} onUnhide={onUnhide} />
                <RowMenu label={`Page actions ${row.label}`}>{menu}</RowMenu>
              </span>
            ) : (
              <RowMenu label={`Page actions ${row.label}`}>{menu}</RowMenu>
            )
          }
          current={current}
          selected={selected}
          selecting={selecting}
          onSelectChange={onCheck}
          selectionLabel={`Select page ${row.label}`}
          ariaLabel={sheet ? `Sheet ${sheet.number}` : `Page ${row.label}`}
          onClick={onClick}
          onCaptionDoubleClick={renamable ? onStartRename : undefined}
        />
      </span>
    </RowContextMenu>
  )
}

/**
 * What an item's controls do, read when they are used: an item renders only for a change it shows,
 * so these must be the list's latest, not the ones of its last render.
 */
export interface PageItemActions {
  goToPage(pageId: string): void
  startRename(pageId: string): void
  rename(pageId: string, label: string): string | null
  renameDone(): void
  click(row: PageItem, event: MouseEvent): void
  check(pageId: string, checked: boolean, modifiers: RowCheckModifiers): void
  unhide(sheetId: string): void
  toggleEarlier(sheetId: string): void
  openRevision(sheet: SheetCard): void
  /** A sheet in a new Sheets tab of the project (STB4). */
  openInNewTab(sheetId: string): void
}

/** The list's own entries of a row's menus, from its latest render. */
export const PageItemMenus = createContext<((row: PageRow) => ReactNode) | null>(null)

/** Mounted only while a menu is open, so no row builds its menu, and an open one stays live. */
function PageItemMenuEntries({ row }: { row: PageRow }) {
  return useContext(PageItemMenus)?.(row)
}

/**
 * One item of the list: what `ItemView`'s slot holds, its drag handle around a row or a tile. Each
 * prop is a value that changes only when the item shows it, or stable, so a change of the current
 * sheet renders the two items it moves between. A prop read from something that changes without a
 * render of this item is resolved by the list and passed in (`reader`, from `contentOf`); what acts
 * reads `actions` and `PageItemMenus` when it is used. The drawer counts only for an item that
 * paints with it (`samePageItemProps`).
 */
export const PageListItem = memo(function PageListItem({
  row,
  current,
  actions,
  canRename,
  sheetTabs,
  dragged,
  earlierOpen = false,
  mode,
  boxPx,
  boxHeightPx,
  barFlow,
  scaleChip,
  scaleTag,
  reader,
  sourceIndex,
  fileKey,
  layerVisibility,
  ...item
}: PagePicture & {
  row: PageItem
  current: boolean
  actions: RefObject<PageItemActions>
  page: PdfPage | undefined
  markups: readonly PdfMarkup[] | undefined
  drawMarkup: MarkupBatchDrawer
  headerFooters?: readonly PdfMarkup[] | undefined
  formDraws?: readonly PlacedFormDraw[] | undefined
  selected: boolean
  selecting: boolean
  renaming: boolean
  /** Rename is offered. */
  renamable: boolean
  /** A command can rename the page here. */
  canRename: boolean
  /** A sheet opens in a new Sheets tab on ⌘-click and middle-click (a project's tab, STB4). */
  sheetTabs: boolean
  /** The item is on its way in a drag. */
  dragged: boolean
  noTakeoff?: string | undefined
  sheetMarks?: SheetRowMarks
  isNew?: boolean
  /** The sheet's earlier revisions are shown under it. */
  earlierOpen?: boolean
  /** From `ItemViewRenderContext`. */
  mode: ItemViewMode
  size: ItemViewSize
  boxPx: number
  boxHeightPx: number
  barFlow?: ItemBarFlow | undefined
  scaleChip?: { text: string; title: string } | null
  scaleTag?: { short: string; full: string } | null
}) {
  const { pageId, sheet } = row
  const earlierCount = sheet ? sheet.revisionCount - 1 : 0
  const shared = {
    ...item,
    row,
    current,
    picture: { reader, sourceIndex, fileKey, layerVisibility },
    onGoToPage: () => actions.current.goToPage(pageId),
    onStartRename: canRename ? () => actions.current.startRename(pageId) : undefined,
    onRename: (label: string) => actions.current.rename(pageId, label),
    onRenameDone: () => actions.current.renameDone(),
    onClick: (event: MouseEvent) => actions.current.click(row, event),
    onCheck: (checked: boolean, modifiers: RowCheckModifiers) =>
      actions.current.check(pageId, checked, modifiers),
    menuItems: <PageItemMenuEntries row={row} />,
    ...(sheet ? { sheet } : {}),
    ...(sheet?.hidden ? { onUnhide: () => actions.current.unhide(sheet.sheetId) } : {}),
    ...(sheet && earlierCount > 0
      ? {
          earlier: {
            count: earlierCount,
            open: earlierOpen,
            toggle: () => actions.current.toggleEarlier(sheet.sheetId),
          },
        }
      : {}),
  }
  return (
    <div
      data-list-drag-row={pageId}
      className={cn(barFlow && 'h-full', dragged && 'opacity-40')}
      // Middle-click a sheet: a new Sheets tab at it (STB4); no autoscroll on the press.
      {...(sheet && sheetTabs
        ? {
            onMouseDown: (event: MouseEvent) => {
              if (event.button === 1) event.preventDefault()
            },
            onAuxClick: (event: MouseEvent) => {
              if (event.button !== 1) return
              event.preventDefault()
              actions.current.openInNewTab(sheet.sheetId)
            },
          }
        : {})}
    >
      {mode === 'icons' ? (
        <PageTileItem
          {...shared}
          boxPx={boxPx}
          scaleChip={scaleChip}
          noRevision={!!barFlow && item.size === 'tiny'}
        />
      ) : (
        <PageRowItem
          {...shared}
          thumbnails={mode === 'list'}
          {...(barFlow ? { bar: { boxPx, boxHeightPx } } : {})}
          scaleTag={scaleTag}
        />
      )}
    </div>
  )
}, samePageItemProps)

/** An earlier revision's row in the list, which opens it (`EarlierRevisionRow`). */
export const EarlierRevisionItem = memo(function EarlierRevisionItem({
  sheet,
  icons,
  actions,
}: {
  sheet: SheetCard
  icons: boolean
  actions: RefObject<PageItemActions>
}) {
  return (
    <EarlierRevisionRow
      sheet={sheet}
      icons={icons}
      onOpen={() => actions.current.openRevision(sheet)}
    />
  )
})
