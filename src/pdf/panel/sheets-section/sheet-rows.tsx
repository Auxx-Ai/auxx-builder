/**
 * The Sheets section's rows: a sheet's label in the page row (`PageRowItem`,
 * `../pages-browser/page-items.tsx`), its "n earlier" toggle and the indented rows of its earlier
 * revisions.
 *
 * A sheet the user hid, listed by Show hidden sheets or a changed filter: faded (muted text, the
 * picture at half opacity), `EyeOff` as its mark, an Unhide (`Eye`) button on hover before the
 * row's ⋯, as switched-off guide entries look (`set-project-notes.tsx`). The row menus' Hide /
 * Unhide act on the selection, with counts.
 *
 * A sheet whose file the background index has not done yet says so beside its marks: "Indexing…"
 * while queued or running, "Index failed · Retry" after a failure (`SheetIndexBadge`). Everything
 * that does not need the index works meanwhile.
 */
import {
  ChevronDown,
  ChevronRight,
  Eye,
  EyeOff,
  History,
  Layers,
  Loader2,
  Plus,
  RotateCw,
} from 'lucide-react'
import { SidebarIcon } from '../../../ui/icons/sidebar-icon'
import { memo, type ReactNode, useSyncExternalStore } from 'react'
import { TreeRow, TreeRowButton } from '../../../ui/components/tree-row'
import { cn } from '../../../ui/lib/utils'
import {
  RowMenuCheckboxItem,
  RowMenuItem,
  RowMenuSeparator,
  RowMenuSub,
} from '../../../ui/row-menu'
import type { ProjectSheetTab } from '../../app/project-sheet-tab'
import { Count, countText } from '../count'
import type { PageRow } from '../panel-model'
import {
  retrySheetIndex,
  sheetIndexState,
  subscribeSheetIndexStates,
} from '../../drawing-index/sheet-index-states'
import type { SheetIndexState } from '../../drawing-index/sheet-queue'
import type { SheetCollectionChoice } from '../../project/sheet-collections'
import { collectionCheck, newCollectionMenuLabel } from './collection-flows-model'
import type { SheetRowMarks } from './marks'
import type { SheetCard, SheetsGridGroupKey } from './model'

/** A discipline as a header or a divider shows it. */
export interface SheetGroupLabel {
  /** Its name. */
  label: string
  /** Its letter, `§` for the specs, `–` for no discipline. */
  code: string
  count: number
  /** "Architectural, 12 sheets". */
  ariaLabel: string
}

/** A discipline's header in the Sheets section: its name and count, a click folds it. */
export const SheetGroupHeader = memo(function SheetGroupHeader({
  groupKey,
  isOpen,
  tab,
  label,
  code,
  count,
  ariaLabel,
}: SheetGroupLabel & {
  groupKey: SheetsGridGroupKey
  isOpen: boolean
  tab: Pick<ProjectSheetTab, 'toggleSectionGroup'>
}) {
  return (
    <div data-sheets-group={groupKey}>
      <TreeRow
        compact
        icon={
          <span className="w-4 text-center text-[10px] font-semibold" aria-hidden="true">
            {code}
          </span>
        }
        label={label}
        secondary={<Count value={count} title={countText(count, 'sheet', 'sheets')} />}
        expandable
        expandId={groupKey}
        isOpen={isOpen}
        onToggleOpen={() => tab.toggleSectionGroup(groupKey)}
        onRowClick={() => tab.toggleSectionGroup(groupKey)}
        ariaLabel={ariaLabel}
      />
    </div>
  )
})

/**
 * A sheet's bulletin marks (passive): the New dot (not opened since its latest change arrived) and
 * the issue badge ("Bulletin 3 · 4 changes"), the narrative's cross-check note as the badge's
 * tooltip. Nothing to click: they go by themselves.
 */
export function SheetMarks({
  marks,
  isNew,
  compact,
}: {
  marks: SheetRowMarks | undefined
  isNew: boolean
  /** On a tile: the badge on the picture. */
  compact?: boolean
}) {
  if (!marks?.badge && !isNew) return null
  const tooltip = [marks?.badge, marks?.narrative, marks?.note].filter(Boolean).join('\n')
  return (
    <>
      {isNew && (
        <span
          role="img"
          aria-label="New: not opened since this revision arrived"
          title="New: not opened since this revision arrived"
          className="size-2 shrink-0 rounded-full bg-info"
          data-sheet-new
        />
      )}
      {marks?.badge && (
        <span
          className={cn(
            'shrink truncate rounded-sm bg-info/10 px-1 text-[10px] leading-3.5 text-info',
            compact && 'bg-background/80 shadow-xs backdrop-blur-sm',
          )}
          title={tooltip}
          data-sheet-badge={marks.badge}
        >
          {marks.badge}
        </span>
      )}
    </>
  )
}

/** Sheet file `sha256`'s state in the background index, followed; null: no file. */
export function useSheetIndexState(sha256: string | null): SheetIndexState | null {
  const read = () => (sha256 ? sheetIndexState(sha256) : null)
  return useSyncExternalStore(subscribeSheetIndexStates, read, read)
}

/**
 * "Indexing…" while the sheet's file waits in the background index or runs (a spinner while it
 * runs), "Index failed · Retry" after a failure, which queues it again. Nothing once indexed.
 */
export function SheetIndexBadge({
  sha256,
  compact,
}: {
  sha256: string | null
  /** On a tile: the badge on the picture. */
  compact?: boolean
}) {
  const state = useSheetIndexState(sha256)
  if (!state || !sha256) return null
  const chip = cn(
    'flex shrink-0 items-center gap-0.5 rounded-sm px-1 text-[10px] leading-3.5',
    compact && 'bg-background/80 shadow-xs backdrop-blur-sm',
  )
  if (state === 'failed')
    return (
      <button
        type="button"
        className={cn(chip, 'bg-destructive/10 text-destructive hover:bg-destructive/20')}
        title="The drawing index could not read this sheet. Retry"
        data-sheet-index="failed"
        onClick={(event) => {
          event.stopPropagation()
          retrySheetIndex(sha256)
        }}
      >
        <RotateCw aria-hidden className="size-2.5" />
        Index failed · Retry
      </button>
    )
  return (
    <span
      className={cn(chip, 'text-muted-foreground', !compact && 'bg-muted')}
      title="Being indexed in the background: schedules, tags, views and scales come when it is done. You can open and mark it up now."
      data-sheet-index={state}
    >
      {state === 'running' && <Loader2 aria-hidden className="size-2.5 animate-spin" />}
      Indexing…
    </span>
  )
}

/** A sheet's earlier revisions: how many, shown under it or not, and the toggle. */
export interface EarlierRevisions {
  count: number
  open: boolean
  toggle: () => void
}

/**
 * A sheet's row label in the Sheets section (SR15): its number, revision and title (on a second
 * line beside a picture), the issue it came with, then the page row's tags. `data-sheet-marks` is
 * where the bulletin marks (the issue badge, the New dot) go.
 */
export function SheetRowLabel({
  row,
  sheet,
  thumbnail,
  twoLines,
  tags,
  marks,
  isNew = false,
}: {
  row: PageRow
  sheet: SheetCard
  thumbnail: ReactNode
  twoLines: boolean
  tags: ReactNode
  /** The bulletin marks of the sheet's latest change. */
  marks?: SheetRowMarks
  isNew?: boolean
}) {
  // A hidden sheet shown (HS7): the picture faded; beside a picture its mark is in the label.
  const picture =
    sheet.hidden && thumbnail ? <span className="shrink-0 opacity-50">{thumbnail}</span> : thumbnail
  // The narrative's line for the sheet (SR14): its own line in the list with pictures.
  const narrative = twoLines && marks?.narrative && (
    <span
      className="truncate text-xs text-muted-foreground italic"
      data-sheet-narrative
      title={[marks.narrative, marks.note].filter(Boolean).join('\n')}
    >
      {marks.narrative}
    </span>
  )
  const title = sheet.title && (
    <span className="truncate text-muted-foreground" data-sheet-title>
      {sheet.title}
    </span>
  )
  const issue = sheet.issueName && (
    <span
      className="shrink-0 truncate text-xs text-muted-foreground"
      data-sheet-issue
      title={`Came with ${sheet.issueName}`}
    >
      {sheet.issueName}
    </span>
  )
  return (
    <span
      className={cn('flex min-w-0 items-center gap-2', sheet.hidden && 'text-muted-foreground')}
      data-pdf-page-row={row.pageId}
      data-sheet-row={sheet.number}
      {...(sheet.hidden ? { 'data-sheet-hidden': true } : {})}
      data-list-drag-target
    >
      {picture}
      <span className={cn('flex min-w-0', twoLines ? 'flex-col' : 'items-center gap-1.5')}>
        <span className="flex min-w-0 items-center gap-1">
          {sheet.hidden && twoLines && (
            <EyeOff className="size-3 shrink-0" aria-label="Hidden by you" />
          )}
          <span className="shrink-0 truncate font-medium" data-pdf-page-label>
            {sheet.number}
          </span>
          {sheet.revisionLabel && (
            <span
              className="shrink-0 rounded-sm border px-1 text-[10px] leading-3.5 text-muted-foreground"
              data-sheet-revision
            >
              {sheet.revisionLabel}
            </span>
          )}
          <span className="flex min-w-0 items-center gap-1 empty:hidden" data-sheet-marks>
            <SheetMarks marks={marks} isNew={isNew} />
            <SheetIndexBadge sha256={sheet.current ? sheet.sha256 : null} />
          </span>
          {!twoLines && title}
          {!twoLines && issue}
          {tags}
        </span>
        {twoLines && (title || issue) && (
          <span className="flex min-w-0 items-center gap-1.5 text-xs">
            {title}
            {issue}
          </span>
        )}
        {narrative}
      </span>
    </span>
  )
}

/** "Hide 9 sheets" / "Unhide sheet" in a sheet's row menus: on the selection, with counts. */
export function SheetHiddenMenuItems({
  hide,
  unhide,
  onHidden,
  before,
}: {
  /** Sheets of the selection (or the row) shown now. */
  hide: readonly string[]
  /** Sheets of the selection (or the row) the user hid. */
  unhide: readonly string[]
  onHidden(sheetIds: readonly string[], hidden: boolean): void
  /** Beside them, with no line between: Collections ▸. */
  before?: ReactNode
}) {
  if (!hide.length && !unhide.length) return null
  return (
    <>
      <RowMenuSeparator />
      {before}
      {hide.length > 0 && (
        <RowMenuItem data-testid="sheet-hide" onSelect={() => onHidden(hide, true)}>
          <EyeOff />
          {hide.length === 1 ? 'Hide sheet' : `Hide ${hide.length} sheets`}
        </RowMenuItem>
      )}
      {unhide.length > 0 && (
        <RowMenuItem data-testid="sheet-unhide" onSelect={() => onHidden(unhide, false)}>
          <Eye />
          {unhide.length === 1 ? 'Unhide sheet' : `Unhide ${unhide.length} sheets`}
        </RowMenuItem>
      )}
    </>
  )
}

/**
 * Collections ▸ in a sheet's row menus: New collection… from `targets`, then each collection as a
 * check box. A click adds the rest or, when all are in, takes them all out, and the menu stays
 * open.
 */
export function SheetCollectionsMenuItem({
  targets,
  collections,
  onNew,
  onMembership,
}: {
  /** The sheets of the selection (or the row). */
  targets: readonly string[]
  collections: readonly SheetCollectionChoice[]
  onNew(targets: readonly string[]): void
  onMembership(collectionId: string, targets: readonly string[], member: boolean): void
}) {
  return (
    <RowMenuSub
      data-testid="sheet-collections-menu"
      contentClassName="max-h-80 w-72 overflow-y-auto"
      label={
        <>
          <Layers />
          Collections
        </>
      }
    >
      <RowMenuItem data-testid="sheet-collections-new" onSelect={() => onNew(targets)}>
        <Plus />
        {newCollectionMenuLabel(targets.length)}
      </RowMenuItem>
      {collections.length > 0 && <RowMenuSeparator />}
      {collections.map((collection) => {
        const { all, note } = collectionCheck(collection.sheetIds, targets)
        return (
          <RowMenuCheckboxItem
            key={collection.id}
            checked={all}
            keepOpen
            data-sheet-collection-item={collection.name}
            onSelect={() => onMembership(collection.id, targets, !all)}
          >
            <span className="min-w-0 flex-1 truncate" title={collection.name}>
              {collection.name}
            </span>
            {note && (
              <span
                className="text-xs text-muted-foreground tabular-nums"
                data-sheet-collection-note
              >
                {note}
              </span>
            )}
          </RowMenuCheckboxItem>
        )
      })}
    </RowMenuSub>
  )
}

/** The hover button Unhide (`Eye`) before a hidden sheet's ⋯ (HS7). */
export function UnhideSheetButton({ number, onUnhide }: { number: string; onUnhide(): void }) {
  return (
    <TreeRowButton
      aria-label={`Unhide ${number}`}
      tooltipText="Unhide"
      data-sheet-unhide-button={number}
      onClick={onUnhide}
    >
      <Eye />
    </TreeRowButton>
  )
}

/** "n earlier" on a sheet's row: its earlier revisions shown under it, or not. */
export function EarlierRevisionsButton({
  earlier,
  number,
}: {
  earlier: EarlierRevisions
  number: string
}) {
  return (
    <button
      type="button"
      aria-expanded={earlier.open}
      aria-label={`${earlier.open ? 'Hide' : 'Show'} earlier revisions of ${number}`}
      className="flex shrink-0 items-center gap-0.5 rounded-md px-1 text-[10px] text-muted-foreground hover:bg-accent hover:text-foreground"
      data-sheet-earlier={number}
      onClick={(event) => {
        event.stopPropagation()
        earlier.toggle()
      }}
    >
      {earlier.open ? <ChevronDown className="size-3" /> : <ChevronRight className="size-3" />}
      {earlier.count} earlier
    </button>
  )
}

export function EarlierRevisionsMenuItem({ earlier }: { earlier: EarlierRevisions }) {
  return (
    <RowMenuItem onSelect={earlier.toggle}>
      <History />
      {earlier.open
        ? 'Hide earlier revisions'
        : `Show ${countText(earlier.count, 'earlier revision', 'earlier revisions')}`}
    </RowMenuItem>
  )
}

/**
 * An earlier revision of a sheet, indented under the sheet's row (the Sheets section, "n earlier"):
 * its number, revision ("Rev 2 · superseded") and issue. A click opens that revision read-only
 * (sheet history: the Versions view with its snapshot markups).
 */
export function EarlierRevisionRow({
  sheet,
  icons,
  onOpen,
}: {
  sheet: SheetCard
  icons: boolean
  onOpen: () => void
}) {
  const revision = `${sheet.revisionLabel ?? `#${sheet.revisionIndex + 1}`} · superseded`
  return (
    <span
      className={cn('block', icons && 'pt-1')}
      data-sheet-earlier-row={`${sheet.number}|${sheet.revisionIndex}`}
    >
      <TreeRow
        compact
        depth={icons ? 0 : 1}
        icon={<SidebarIcon id="recent" />}
        rowClassName="text-muted-foreground"
        label={
          <span className="flex min-w-0 items-center gap-1">
            <span className="truncate">{sheet.number}</span>
            <span
              className="shrink-0 rounded-sm border border-dashed px-1 text-[10px] leading-3.5"
              data-sheet-revision
            >
              {revision}
            </span>
            {sheet.issueName && <span className="truncate text-xs">{sheet.issueName}</span>}
          </span>
        }
        ariaLabel={`Sheet ${sheet.number}, ${revision}`}
        onRowClick={onOpen}
      />
    </span>
  )
}
