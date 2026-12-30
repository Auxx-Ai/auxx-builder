/**
 * The rows shared by the sidebar sections that list takeoff fields and their values, Categories and
 * Zones: one look and one behaviour, each section saying what its rows hold, select and count
 * through props.
 *
 * - `FieldSetRow` and `FieldValueRow`: a field's row (Color by column and menu) and a value's row
 *   (swatch, rename in place, hover actions, toggle columns).
 * - `GroupLayerToggles`: the lock and eye of any group of items, whatever an item is.
 * - `useMarkupLocate`: the target button, one open per section.
 * - `useTreeSearch`, `TreeSearchField`: a search that opens matching rows on its own, leaving what
 *   the user closed untouched.
 * - `Swatch`, `ColumnToggle`: the parts of those rows.
 */
import { Hash, Palette, Settings2 } from 'lucide-react'
import { type ReactNode, type RefObject, useState } from 'react'
import { IconButton } from '../../ui/components/icon-button'
import {
  groupState,
  LayerToggleColumns,
  LayerToggleSlot,
  type LayerVisibility,
  LockToggle,
  nextVisibility,
  nextVisibilityText,
  VisibilityToggle,
} from '../../ui/components/layer-toggles'
import { SectionToolbarSearch } from '../../ui/components/section-toolbar'
import { RowHoverActions, TreeRow, type TreeRowProps } from '../../ui/components/tree-row'
import { FillPatternOverlay } from '../../ui/fill-pattern-preview'
import { useExpandState } from '../../ui/lib/expand/scope'
import { cn } from '../../ui/lib/utils'
import { useRowRename } from '../../ui/rename-input'
import { RowContextMenu, RowMenu, RowMenuItem, RowMenuSeparator } from '../../ui/row-menu'
import type { PdfBox } from '../../integrations/pdf'
import { markupBounds } from '../markups/geometry/hits'
import type { PdfDocument } from '../model/document'
import type { PdfFillPattern } from '../model/markup'
import { Count, countText } from '../panel/count'
import { cascadeRefusal } from '../store/file-store'
import type { SheetQuery, SheetStoreCascades } from '../store/types'
import type { EyeState, HideMode } from '../view/hide-isolate'
import { type PdfPageStore, usePdfCurrentPage } from '../workspace/page-store'
import { categoryKey } from './categories'
import { itemBox, type LocateStep, ObjectLocate, pulseBox } from './condition-locate'
import { type ConditionPlace, markupPlaces, zonePlaces } from './condition-places'

type DataAttribute = `data-${string}`

/** A column toggle of the field and value rows: blue when on, faint when off (as the eyes). */
export function ColumnToggle({
  on,
  label,
  tooltip,
  disabledReason,
  icon,
  data,
  onToggle,
}: {
  on: boolean
  label: string
  tooltip: string
  disabledReason?: string
  icon: ReactNode
  /** The button's `data-` attributes. */
  data?: { [key: DataAttribute]: string | boolean | undefined }
  onToggle: () => void
}) {
  return (
    <IconButton
      size="icon-xs"
      label={label}
      tooltip={tooltip}
      disabledReason={disabledReason}
      aria-pressed={on}
      {...data}
      className={cn(
        'size-6 shrink-0 [&_svg]:size-3.5',
        on ? 'text-info hover:text-info' : 'text-muted-foreground/40 hover:text-foreground',
      )}
      onClick={(event) => {
        event.stopPropagation()
        onToggle()
      }}
    >
      {icon}
    </IconButton>
  )
}

/**
 * A value's swatch in its row (the Categories dialog's look, not a control here), with the value's
 * hatch over it.
 */
export function Swatch({
  color,
  pattern,
}: {
  color: string
  pattern?: PdfFillPattern | undefined
}) {
  return (
    <span
      aria-hidden="true"
      className="relative block size-3 shrink-0 overflow-hidden rounded-sm border"
      style={{ background: color }}
      data-category-swatch-pattern={pattern?.pattern}
    >
      {pattern && <FillPatternOverlay pattern={pattern.pattern} color={pattern.color} />}
    </span>
  )
}

const visibilityOfMode = (mode: HideMode | null): LayerVisibility =>
  mode === 'hide' ? 'hidden' : mode === 'dim' ? 'dimmed' : 'shown'

/** The eye of an item of a group (a Categories value, a zone), in the tab's hidden set. */
export interface GroupVisibility<Item> {
  modeOf: (item: Item) => HideMode | null
  /** Dims the items, hides them or shows them. */
  setEye: (items: readonly Item[], eye: EyeState) => void
}

/** The lock of an item of a group, in the tab's pick locks. */
export interface GroupLocks<Item> {
  isLocked: (item: Item) => boolean
  setLocked: (items: readonly Item[], locked: boolean) => void
}

/**
 * The lock and eye columns of a group of items (one item, or all those a parent row stands for),
 * reading the group's state with `groupState`. Goes inside `LayerToggleColumns`; each column is
 * absent without its `locks` or `visibility`.
 */
export function GroupLayerToggles<Item>({
  items,
  name,
  visibility,
  locks,
  empty = false,
}: {
  items: readonly Item[]
  /** The name in the toggles' labels and tooltips. */
  name: string
  visibility?: GroupVisibility<Item> | undefined
  locks?: GroupLocks<Item> | undefined
  /** Keeps the columns' places with no controls (a row that hides and locks nothing). */
  empty?: boolean
}) {
  if (empty)
    return (
      <>
        {locks && <LayerToggleSlot />}
        {visibility && <LayerToggleSlot />}
      </>
    )
  const eye = groupState(
    items.map((item) => visibilityOfMode(visibility?.modeOf(item) ?? null)),
    'shown',
  )
  return (
    <>
      {locks && (
        <LockToggle
          state={groupState(
            items.map((item) => (locks.isLocked(item) ? 'locked' : 'unlocked')),
            'unlocked',
          )}
          name={name}
          onToggle={() =>
            locks.setLocked(
              items,
              items.some((item) => !locks.isLocked(item)),
            )
          }
        />
      )}
      {visibility && (
        <VisibilityToggle
          state={eye}
          name={name}
          tooltip={nextVisibilityText(eye, name)}
          onToggle={(event) => visibility.setEye(items, nextVisibility(eye, event.altKey))}
        />
      )}
    </>
  )
}

/** What the target button needs of its section. Without `onLocatePage` or the ref: no target. */
export interface MarkupLocateOptions {
  sheets: SheetQuery
  /** Where the tab's page is read: the popover starts from it. */
  pageStore: PdfPageStore
  /** The tab whose page it is. */
  presentationId: string
  /** Goes to a page, or to `box` of it. */
  onLocatePage?: ((place: ConditionPlace, box?: PdfBox) => void) | undefined
  /** Flashes objects (page mm) on arrival. */
  onFlashObjects?: ((pageId: string, boxes: readonly PdfBox[]) => void) | undefined
  /** The popover closed: the page takes the whole pane again. */
  onLocateEnd?: (() => void) | undefined
  /** The sidebar's one open target: F3 / ⇧F3 step there. */
  locateStepRef?: RefObject<LocateStep | null> | undefined
  /** No popover opens, as the row's objects are not known now; one already open stays. */
  inert?: boolean | undefined
}

/**
 * The target button of a section's rows, with the section's one open popover. `button` gives a
 * row's: `key` is unique among the section's rows, `noun` what the popover counts ("object",
 * "zone", whose places are read from the zone rows), and it is null when the row has nothing to go
 * to and its popover is not open.
 */
export function useMarkupLocate({
  sheets,
  pageStore,
  presentationId,
  onLocatePage,
  onFlashObjects,
  onLocateEnd,
  locateStepRef,
  inert,
}: MarkupLocateOptions) {
  const [locatingKey, setLocatingKey] = useState<string | null>(null)
  // Only an open popover follows the page: closed, a page change renders no row of the section.
  const currentPageId = usePdfCurrentPage(pageStore, locatingKey === null ? null : presentationId)
  const button = (key: string, name: string, noun: string, ids: readonly string[]) => {
    const locating = locatingKey === key
    if (!onLocatePage || !locateStepRef || (!ids.length && !locating)) return null
    const flash = async (place: ConditionPlace, markupIds: readonly string[]) => {
      const markups = await sheets.records(markupIds)
      onFlashObjects?.(
        place.pageId,
        markups.map((markup) => pulseBox(place, markupBounds(markup))),
      )
      return markups
    }
    return (
      <ObjectLocate
        id={key}
        name={name}
        noun={noun}
        readPlaces={() => (noun === 'zone' ? zonePlaces(sheets, ids) : markupPlaces(sheets, ids))}
        sheets={sheets}
        currentPageId={currentPageId}
        readCurrentPageId={() => pageStore.getPage(presentationId)}
        open={locating}
        inert={inert}
        onOpenChange={(next) => {
          setLocatingKey(next ? key : null)
          if (!next) onLocateEnd?.()
        }}
        onLocate={(place) => {
          onLocatePage(place)
          void flash(place, place.markupIds)
        }}
        onLocateItem={(place, markupId) => {
          void flash(place, [markupId]).then(([markup]) => {
            if (markup) onLocatePage(place, itemBox(place, markupBounds(markup)))
          })
        }}
        stepRef={locateStepRef}
      />
    )
  }
  return {
    button,
    /** Whether `key`'s popover is open: its row stays rendered, or F3 would lose its target. */
    isOpen: (key: string) => locatingKey === key,
  }
}

/**
 * A section's search over a tree. `closed` is the open state of the rows to use now: rows with
 * matches open by themselves, so what is closed during a search is apart from what the user closed
 * before it, and starts over with each change of the search.
 */
export function useTreeSearch() {
  const [query, setQuery] = useState('')
  const closedRows = useExpandState()
  const searchClosed = useExpandState()
  const searching = query.trim() !== ''
  return {
    query,
    searching,
    search: (next: string) => {
      setQuery(next)
      searchClosed.clear()
    },
    closed: searching ? searchClosed : closedRows,
  }
}

/** The search field of a section's toolbar, for `useTreeSearch`; Escape clears it. */
export function TreeSearchField({
  label,
  query,
  onSearch,
}: {
  /** Its accessible name and placeholder ("Search categories"). */
  label: string
  query: string
  onSearch: (query: string) => void
}) {
  return (
    <SectionToolbarSearch
      aria-label={label}
      placeholder={label}
      value={query}
      onChange={(event) => onSearch(event.target.value)}
      onKeyDown={(event) => {
        event.stopPropagation()
        if (event.key === 'Escape') onSearch('')
      }}
    />
  )
}

/**
 * Renames a choice in its field, in place: `rename.start(choiceRenameKey(fieldId, name), name)`.
 * Every value held of it follows on every sheet (owner decision 6 of takeoff-fields.md); a locked
 * zone holding it refuses (decision 5).
 */
export function useChoiceRename(
  document: PdfDocument,
  cascades: SheetStoreCascades,
  onRenamed: (fieldId: string, from: string, to: string) => void,
  /** Why no rename is taken now; it stays on the field, with the name typed. */
  blocked?: string | null,
) {
  return useRowRename((key, name) => {
    if (blocked) return blocked
    const at = key.indexOf('\n')
    const fieldId = key.slice(0, at)
    const from = key.slice(at + 1)
    const field = document.records.fields?.find((entry) => entry.id === fieldId)
    if (!field) return 'The field no longer exists.'
    const choices = (field.choices ?? []).map((choice) =>
      categoryKey(choice.name) === categoryKey(from) ? { ...choice, name } : choice,
    )
    const refusal = cascadeRefusal(cascades.editField(fieldId, { choices }))
    if (!refusal) onRenamed(fieldId, from, name.trim())
    return refusal
  })
}

/** A choice's key in `useChoiceRename` (and among its section's rows). */
export const choiceRenameKey = (fieldId: string, name: string) => `${fieldId}\n${name}`

/** Why a field does not color or hatch the page, and what its row says of it. */
export interface FieldPaintRefusal {
  color: string
  pattern: string
  note: string
}

const EDGES_ONLY_REFUSAL: FieldPaintRefusal = {
  color: 'A set of edges only does not color the page',
  pattern: 'A set of edges only does not hatch the page',
  note: 'Tags edges only',
}

/**
 * A field's row at depth 0 with its values nested under it: a click opens and closes it, its menu
 * and a column color the page by the field (View › Color by; its zones drawn faintly), its menu
 * hatches the page by it (View › Pattern by), and the field coloring the page says so.
 */
export function FieldSetRow({
  set,
  icon,
  kindLabel,
  manageLabel,
  attributes,
  paints,
  paintRefusal = EDGES_ONLY_REFUSAL,
  colored,
  hatched,
  onColorBy,
  onPatternBy,
  onManage,
  listed,
  valueCount,
  open,
  onToggleOpen,
  toggles,
  children,
}: {
  set: { id: string; name: string }
  icon: ReactNode
  /** Names the row to assistive tech: "Category set Pour", "Category set actions Pour". */
  kindLabel: string
  /** The menu's way to the Fields dialog: "Manage categories…". */
  manageLabel: string
  /** The `data-` attribute names of the row and of its Color by and Pattern by marks. */
  attributes: { row: DataAttribute; colorBy: DataAttribute; patternBy: DataAttribute }
  /** Whether the field can color or hatch the page. */
  paints: boolean
  /** Why it cannot; default: a field of edges only. */
  paintRefusal?: FieldPaintRefusal | undefined
  /** The field colors the active tab. */
  colored: boolean
  /** The field hatches the active tab. */
  hatched: boolean
  /** Colors the active tab by a field; null: by condition. */
  onColorBy: (setId: string | null) => void
  /** Hatches the active tab by a field; null: own patterns. Absent: no Pattern by item. */
  onPatternBy?: ((setId: string | null) => void) | undefined
  onManage: (setId: string) => void
  /** How many of the field's values are listed now, and how many it has. */
  listed: number
  valueCount: number
  open: boolean
  onToggleOpen: () => void
  /** The columns after Color by (`GroupLayerToggles`). */
  toggles: ReactNode
  /** The nested value rows; falsy: the row does not expand. */
  children: ReactNode
}) {
  const menu = (
    <>
      <RowMenuItem
        disabled={!paints}
        title={paints ? undefined : paintRefusal.color}
        onSelect={() => onColorBy(colored ? null : set.id)}
      >
        <Palette />
        {colored ? 'Color by condition' : `Color by ${set.name}`}
      </RowMenuItem>
      {onPatternBy && (
        <RowMenuItem
          disabled={!paints}
          title={paints ? undefined : paintRefusal.pattern}
          onSelect={() => onPatternBy(hatched ? null : set.id)}
        >
          <Hash />
          {hatched ? 'Pattern by condition' : `Pattern by ${set.name}`}
        </RowMenuItem>
      )}
      <RowMenuSeparator />
      <RowMenuItem onSelect={() => onManage(set.id)}>
        <Settings2 />
        {manageLabel}
      </RowMenuItem>
    </>
  )
  const expandable = !!children
  return (
    <RowContextMenu items={menu}>
      <TreeRow
        compact
        icon={icon}
        label={set.name}
        ariaLabel={`${kindLabel} ${set.name}`}
        description={
          paints ? (colored ? `${set.name} colors the page` : undefined) : paintRefusal.note
        }
        secondary={
          <>
            {hatched && (
              <Hash
                aria-hidden="true"
                className="inline size-3 text-primary-500"
                {...{ [attributes.patternBy]: '' }}
              />
            )}
            <Count
              value={listed}
              title={
                listed === valueCount
                  ? countText(valueCount, 'value', 'values')
                  : `${listed} of ${countText(valueCount, 'value', 'values')}`
              }
            />
          </>
        }
        secondaryPlacement="title"
        rowProps={{
          [attributes.row]: set.id,
          'data-color-by': colored || undefined,
          'data-pattern-by': hatched || undefined,
        }}
        expandable={expandable}
        expandId={expandable ? set.id : undefined}
        isOpen={open}
        onToggleOpen={onToggleOpen}
        onClick={onToggleOpen}
        endActions={<RowMenu label={`${kindLabel} actions ${set.name}`}>{menu}</RowMenu>}
        trailing={
          <LayerToggleColumns>
            <ColumnToggle
              on={colored}
              label={colored ? 'Color by condition' : `Color by ${set.name}`}
              tooltip={
                colored
                  ? `${set.name} colors the page: click to color by condition`
                  : `Color the page by ${set.name}`
              }
              disabledReason={paints ? undefined : paintRefusal.color}
              icon={<Palette />}
              data={{ [attributes.colorBy]: colored ? '' : undefined }}
              onToggle={() => onColorBy(colored ? null : set.id)}
            />
            {toggles}
          </LayerToggleColumns>
        }
      >
        {children}
      </TreeRow>
    </RowContextMenu>
  )
}

/** What `useRowRename().row` gives a row being renamed; null otherwise. */
export type RowRenaming = { titleContent: ReactNode; actions: ReactNode } | null

/**
 * A value's row at depth 1: swatch, name, hover actions and ⋯ menu (also on a right-click), toggle
 * columns, renamed in place. While renaming, the field and its Accept and Cancel replace the
 * secondary text, the actions, the columns, the row click and the right-click menu. The `TreeRow`
 * props passed on say what a click does and, for a value with rows under it, how it expands.
 */
export function FieldValueRow({
  color,
  pattern,
  label,
  renaming,
  onStartRename,
  menu,
  menuLabel,
  hoverActions,
  columns,
  secondary,
  onRowClick,
  ...row
}: {
  color: string
  pattern?: PdfFillPattern | undefined
  label: string
  /** `useRowRename().row(key, label)`. */
  renaming: RowRenaming
  /** A double-click on the name. */
  onStartRename: () => void
  /** The items of the ⋯ menu and the right-click menu. */
  menu: ReactNode
  /** The ⋯ button's accessible name. */
  menuLabel: string
  /** The buttons shown on hover, before ⋯ (the target, a +). */
  hoverActions?: ReactNode
  /** The toggle columns (`ColumnToggle`, `GroupLayerToggles`). */
  columns: ReactNode
} & Pick<
  TreeRowProps,
  | 'ariaLabel'
  | 'description'
  | 'active'
  | 'rowProps'
  | 'secondary'
  | 'onRowClick'
  | 'expandable'
  | 'expandId'
  | 'isOpen'
  | 'onToggleOpen'
  | 'children'
>) {
  const element = (
    <TreeRow
      compact
      depth={1}
      icon={<Swatch color={color} pattern={pattern} />}
      label={label}
      titleContent={renaming?.titleContent}
      secondary={renaming ? undefined : secondary}
      onRowClick={renaming ? undefined : onRowClick}
      onDoubleClick={onStartRename}
      endActions={
        renaming ? undefined : (
          <RowHoverActions>
            {hoverActions}
            <RowMenu label={menuLabel}>{menu}</RowMenu>
          </RowHoverActions>
        )
      }
      trailing={renaming?.actions ?? <LayerToggleColumns>{columns}</LayerToggleColumns>}
      {...row}
    />
  )
  return renaming ? element : <RowContextMenu items={menu}>{element}</RowContextMenu>
}
