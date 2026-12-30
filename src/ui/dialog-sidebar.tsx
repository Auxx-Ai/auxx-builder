/**
 * The master list of a sidebar + content dialog, as the Design library draws it: one radio group of
 * `h-7` rows under optional group headings, the checked row on the accent, an optional count or
 * secondary text at a row's end, optional "add" rows at the sidebar's foot (+ New project, New
 * folder), groups pinned to the bottom (the library's Trash), groups whose heading collapses them
 * (the Sets dialog's folders and Archived) and headings with a rename field and a ⋯ menu (the Sets
 * dialog's library folders); a group's `dropProps` make it a drop row of the drag session (sets
 * dragged onto a folder). An item's `menu` is its ⋯ at the row's end, swapped in for its count on
 * hover (`RowEndSwap`, RO7, RO8), and its right-click menu; `reorder` lets the items be dragged and
 * Alt+↑/↓ moved within their group (RO9, RO4). `DialogSidebarSelect` lists the same entries as a
 * select for narrow screens, and `DialogSidebarPane` lays out the sidebar beside a pane with the
 * library's 30px header (title or breadcrumb, search) over a `ScrollArea`; `DialogSidebarColumn` is
 * its resizable sidebar column. An item's `add` is a + beside its ⋯ in the same swap. The pane
 * holds the drill-in (`DialogSidebarSubpages`, `useDialogSidebarDrill`, TD8,
 * `dialog-sidebar-drill.tsx`) and lists types with `DialogSidebarTypeRow` (TD7,
 * `dialog-sidebar-type-row.tsx`), both re-exported here. Design-free: the Estimator chunk uses it
 * (`estimator-app-design-free`).
 */
import { ChevronDown, ChevronRight, Plus, Search } from 'lucide-react'
import { motion, useReducedMotion } from 'motion/react'
import { ownerWindow } from '../app-windows/owner'
import { RadioGroup as RadioGroupPrimitive } from 'radix-ui'
import {
  createContext,
  Fragment,
  isValidElement,
  type PointerEvent,
  type ReactNode,
  useContext,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react'
import { createPortal } from 'react-dom'
import { type DialogSize, dialogSizeRem } from './components/dialog'
import { useTileWindow } from '../app-windows/tile-window-context'
import { DIALOG_SPRING } from './components/dialog-nav'
import { createDockResizeDrag } from './components/dock-panel'
import { DragCard } from './components/drag-ghost'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from './components/dropdown-menu'
import { RESIZE_HANDLE_X } from './lib/resize-handle'
import { InputGroup, InputGroupAddon, InputGroupInput } from './components/input-group'
import { TILE_TOOLBAR_SEGMENTS_CLASS } from './components/tile-toolbar'
import { ReorderList } from './components/reorder-list'
import { IconButton } from './components/icon-button'
import { RowEndSwap } from './components/row-end-swap'
import { ScrollArea } from './components/scroll-area'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from './components/select'
import { DialogSidebarPhoneBar, DialogSidebarNarrow } from './dialog-sidebar-phone'
import { usePhone } from './lib/device-layout'
import { cn } from './lib/utils'
import { ToolbarScroll } from './toolbar-scroll'
import {
  moveMenuEntries,
  RowContextMenu,
  RowMenu,
  RowMenuEntries,
  type RowMenuEntry,
  RowMenuSeparator,
} from './row-menu'
import {
  clampDialogSidebarWidth,
  DIALOG_SIDEBAR_DEFAULT_WIDTH,
  DIALOG_SIDEBAR_MAX_WIDTH,
  DIALOG_SIDEBAR_MIN_WIDTH,
  DIALOG_SIDEBAR_STEP,
  dialogSidebarMaxWidth,
  readDialogSidebarWidth,
  storeDialogSidebarWidth,
} from './dialog-sidebar-width'
import {
  DialogSidebarDrillCrumbs,
  DialogSidebarDrillProvider,
  type DialogSidebarDrillStack,
  type DialogSidebarRootCrumb,
  dialogSidebarDrillLayout,
  useDialogSidebarDrill,
} from './dialog-sidebar-drill'

export {
  createDialogSidebarDrillStack,
  type DialogSidebarDrillEntry,
  dialogSidebarDrillLayout,
  type DialogSidebarDrillStack,
  type DialogSidebarRootCrumb,
  DialogSidebarSubpage,
  type DialogSidebarSubpageProps,
  DialogSidebarSubpages,
  useDialogSidebarDrill,
} from './dialog-sidebar-drill'
export {
  DialogSidebarFamilyRow,
  type DialogSidebarFamilyRowProps,
  DialogSidebarTypeList,
  type DialogSidebarTypeListProps,
  DialogSidebarTypeRow,
  type DialogSidebarTypeRowProps,
} from './dialog-sidebar-type-row'
import { SearchClearButton } from './components/search-clear'

export interface DialogSidebarItem<T extends string> {
  value: T
  label: string
  icon?: ReactNode
  /** The group's `id`; items without one go in an unnamed first group. */
  group?: string
  /** A count at the row's end (records in a book, documents in a place). */
  count?: number
  /** Muted text at the row's end, in place of `count`. */
  secondary?: ReactNode
  disabled?: boolean
  /** `data-*` attributes of the row, e.g. `{ 'data-library-place': 'designs' }` (drop targets). */
  data?: Readonly<Record<`data-${string}`, string>>
  /** The row's ⋯ menu and right-click menu (RO8). */
  menu?: DialogSidebarItemMenu
  /** A + before the ⋯ that adds an entry to the item ("New type" in Walls; TD9). */
  add?: DialogSidebarItemAdd
}

/**
 * An item's +: an `IconButton` in the row's end swap, before the ⋯ when the item has a `menu`,
 * taking the count's place on hover as the ⋯ does. A click adds without checking the row; `label`
 * is its accessible name and tooltip ("New wall type").
 */
export interface DialogSidebarItemAdd {
  label: string
  onClick: () => void
  disabled?: boolean
}

/**
 * An item's menu (RO8): a ⋯ `RowMenu` at the row's end that takes the place of the count or
 * `secondary` on hover, keyboard focus and touch screens (`RowEndSwap`), and the same entries at a
 * right-click on the row (`RowContextMenu`). Data rather than a `RowMenu` element, so both menus,
 * and the moves of `reorder`, are drawn from it: `entries`, then `items` (`RowMenuItem` children),
 * then with `reorder` the four moves (`moveMenuEntries`), then the trailing destructive `entries`
 * (Delete stays last).
 */
export interface DialogSidebarItemMenu {
  /** The ⋯ button's accessible name ("Category set actions Zones"). */
  label: string
  entries?: readonly RowMenuEntry[]
  items?: ReactNode
}

/**
 * The sidebar's own reordering (RO9): a row press past the drag threshold drags the item to a new
 * place in its group (a click still selects), Alt+↑ / Alt+↓ on a focused item move it one place,
 * Alt+⇧+↑ / Alt+⇧+↓ to the top or the bottom (RO4), and its `menu` gains the four moves.
 * `onMove(movingIds, toIndex, groupId)` gets the item's index in its group's new order (RO3; the
 * unnamed group is `''`), only when the order changes; `canDrop` refuses a place.
 */
export interface DialogSidebarReorder<T extends string = string> {
  onMove(movingIds: readonly T[], toIndex: number, groupId: string): void
  canDrop?(movingIds: readonly T[], toIndex: number, groupId: string): boolean
}

export interface DialogSidebarGroup {
  id: string
  /** The visible heading; none draws the rows only. */
  label?: string
  /** The group's accessible name when it has no heading. */
  ariaLabel?: string
  /** Pinned to the bottom of the sidebar (the library's Trash). */
  pinBottom?: boolean
  /**
   * The heading opens and closes the group (the Sets dialog's folders and Archived): its rows are
   * drawn only while `open`; `count` shows at the heading's end.
   */
  collapse?: { open: boolean; onOpenChange: (open: boolean) => void; count?: number }
  /** Drawn without items too (a folder just made); otherwise a group without items is left out. */
  keepEmpty?: boolean
  /** In place of the heading's label: its rename field (`useRowRename`). */
  titleContent?: ReactNode
  /** At the heading's end: its ⋯ `RowMenu` (shown on hover) or the rename's buttons. */
  actions?: ReactNode
  /** The group's drop row attributes (`useDropRows`' `dropRowProps`), heading and rows alike. */
  dropProps?: { className?: string } & { [key: `data-${string}`]: string | undefined }
  /** The group's own reordering in place of the sidebar's; `false`: none (pinned groups never). */
  reorder?: DialogSidebarReorder | false
}

/** A row at the sidebar's foot that adds an entry ("New crew", "New folder"). */
export interface DialogSidebarAddAction {
  label: string
  onClick: () => void
  disabled?: boolean
  /** The row's icon; a plus by default. */
  icon?: ReactNode
  /** `data-*` attributes of the row (`data-testid`). */
  data?: Readonly<Record<`data-${string}`, string>>
}

/** A foot row whose click opens a menu of what it can add ("New field" ▾: Choice, Number, …). */
export interface DialogSidebarAddMenu extends Omit<DialogSidebarAddAction, 'onClick'> {
  menu: readonly { label: string; icon?: ReactNode; onSelect: () => void }[]
}

export interface DialogSidebarProps<T extends string> {
  /** The accessible name of the sidebar (`nav`). */
  'aria-label': string
  /** The accessible name of the list (the radio group); `aria-label` by default. */
  listLabel?: string
  items: readonly DialogSidebarItem<T>[]
  /** The order and headings of the groups; groups without items are not drawn. */
  groups?: readonly DialogSidebarGroup[]
  value: T
  onValueChange: (value: T) => void
  /**
   * Rows that add an entry ("New crew"; + New project and New folder), at the foot of the sidebar
   * under the pinned groups (the Projects dialog: under Archived).
   */
  addAction?:
    | DialogSidebarAddAction
    | DialogSidebarAddMenu
    | readonly (DialogSidebarAddAction | DialogSidebarAddMenu)[]
  /** A press on an item's row (a drag session's source: sets dragged onto a folder). */
  onItemPointerDown?: (value: T, event: PointerEvent<HTMLButtonElement>) => void
  /** A double-click on an item's row (the shell's Projects dialog opens the project). */
  onItemDoubleClick?: (value: T) => void
  /** The items move within their group by drag, Alt+arrows and their menu (RO9). */
  reorder?: DialogSidebarReorder<T>
  /** Under the list (an organization's storage use, a note). */
  footer?: ReactNode
  className?: string
}

/**
 * Scroll areas inside the pane (a page's own body, as Edit type's) hand the wheel on to the pane's
 * once they cannot scroll: `ScrollArea`'s `overscroll-contain` would otherwise swallow it there.
 */
const NESTED_SCROLL_CHAINS = '[&_[data-slot=scroll-area-viewport]]:overscroll-auto'

/** The thin scrollbar of a sidebar dialog's sidebar and pane (the app's default is `w-2`). */
const DIALOG_SIDEBAR_SCROLLBAR = 'w-1 mr-0.5'

const ROW_CLASS = cn(
  'flex h-7 min-w-0 items-center gap-2 rounded-md px-2 text-left text-sm',
  'hover:bg-accent focus-visible:outline-1 focus-visible:-outline-offset-1 focus-visible:outline-ring',
  '[&_svg]:size-4 [&_svg]:shrink-0 [&_svg]:text-muted-foreground',
)

/** A collapsing group whose heading has closed it: no space under it (TDQ1). */
const closedGroup = (group: DialogSidebarGroup) => group.collapse?.open === false

/** The groups in order with their items; the unnamed group (items without `group`) first. */
export function dialogSidebarGroups<T extends string>(
  items: readonly DialogSidebarItem<T>[],
  groups: readonly DialogSidebarGroup[] = [],
): { group: DialogSidebarGroup; items: DialogSidebarItem<T>[] }[] {
  const known = new Set(groups.map((group) => group.id))
  const loose = items.filter((item) => item.group === undefined || !known.has(item.group))
  return [
    ...(loose.length ? [{ group: { id: '' } as DialogSidebarGroup, items: loose }] : []),
    ...groups.map((group) => ({ group, items: items.filter((item) => item.group === group.id) })),
  ].filter((entry) => entry.items.length > 0 || entry.group.keepEmpty)
}

/** The reordering of `group`'s items (RO9): its own, else the sidebar's; none when pinned or `false`. */
export function dialogSidebarReorderOf<T extends string>(
  group: DialogSidebarGroup,
  reorder?: DialogSidebarReorder<T>,
): DialogSidebarReorder<T> | null {
  if (group.pinBottom || group.reorder === false) return null
  return (group.reorder as DialogSidebarReorder<T> | undefined) ?? reorder ?? null
}

/**
 * A menu's `entries` around the moves (`DialogSidebarItemMenu`): the trailing destructive ones
 * (Delete) after them, the rest before.
 */
export function splitDialogSidebarEntries(entries: readonly RowMenuEntry[]): {
  lead: RowMenuEntry[]
  trail: RowMenuEntry[]
} {
  let at = entries.length
  while (at > 0 && entries[at - 1].destructive) at--
  return { lead: entries.slice(0, at), trail: entries.slice(at) }
}

/** An item's menu (`DialogSidebarItemMenu`), with the moves of `reorder` before its Delete. */
function DialogSidebarMenu({
  menu,
  moves,
}: {
  menu: DialogSidebarItemMenu
  moves?: readonly RowMenuEntry[]
}) {
  const { lead, trail } = splitDialogSidebarEntries(menu.entries ?? [])
  const before = lead.length > 0 || !!menu.items
  return (
    <>
      {lead.length > 0 && <RowMenuEntries entries={lead} />}
      {menu.items}
      {moves && (
        <>
          {before && <RowMenuSeparator />}
          <RowMenuEntries entries={moves} />
        </>
      )}
      {trail.length > 0 && (
        <>
          {(before || moves) && <RowMenuSeparator />}
          <RowMenuEntries entries={trail} />
        </>
      )}
    </>
  )
}

export function DialogSidebar<T extends string>({
  'aria-label': ariaLabel,
  listLabel,
  items,
  groups,
  value,
  onValueChange,
  addAction,
  onItemPointerDown,
  onItemDoubleClick,
  reorder,
  footer,
  className,
}: DialogSidebarProps<T>) {
  const navRef = useRef<HTMLElement | null>(null)
  useEffect(() => {
    const scrollToActive = () => {
      const active = navRef.current?.querySelector<HTMLElement>(
        '[data-sidebar-item][data-state="checked"]',
      )
      active?.scrollIntoView({ block: 'nearest' })
    }
    scrollToActive()
    // The sidebar's own window (a tile window's, not the main one).
    const win = ownerWindow(navRef.current)
    const raf = win.requestAnimationFrame(scrollToActive)
    return () => win.cancelAnimationFrame(raf)
  }, [value])
  const addActions: readonly (DialogSidebarAddAction | DialogSidebarAddMenu)[] =
    addAction === undefined ? [] : 'label' in addAction ? [addAction] : addAction
  const anyActions = items.some((item) => item.menu || item.add)
  const phoneBar = useContext(DialogSidebarPhoneBarContext)
  const ordered = dialogSidebarGroups(items, groups)
  const top = ordered.filter(({ group }) => !group.pinBottom)
  const bottom = ordered.filter(({ group }) => group.pinBottom)
  const lastGroup = (bottom.at(-1) ?? top.at(-1))?.group
  const addRows = addActions.map((action) =>
    'menu' in action ? (
      <DropdownMenu key={action.label}>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            className={cn(ROW_CLASS, 'text-muted-foreground disabled:opacity-50')}
            disabled={action.disabled}
            {...action.data}
          >
            {action.icon ?? <Plus />}
            <span className="min-w-0 flex-1 truncate">{action.label}</span>
            <ChevronDown aria-hidden="true" />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start">
          {action.menu.map((item) => (
            <DropdownMenuItem key={item.label} onSelect={item.onSelect}>
              {item.icon}
              {item.label}
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    ) : (
      <button
        key={action.label}
        type="button"
        className={cn(ROW_CLASS, 'text-muted-foreground disabled:opacity-50')}
        disabled={action.disabled}
        onClick={action.onClick}
        {...action.data}
      >
        {action.icon ?? <Plus />}
        <span className="min-w-0 truncate">{action.label}</span>
      </button>
    ),
  )
  const renderItem = (
    item: DialogSidebarItem<T>,
    place: {
      index: number
      count: number
      reorder: DialogSidebarReorder<T> | null
      groupId: string
    },
    moving: boolean,
  ) => {
    const end = item.secondary ?? item.count
    const { reorder } = place
    // A menu or a +: the wrapper row, whose end swaps the count for them (RO7, TD9). A row without
    // either takes the wrapper too when others have it, so every count lines up (Lifts among types).
    const actions = !!(item.menu || item.add)
    const wrapped = actions || anyActions
    const radio = (
      <RadioGroupPrimitive.Item
        key={wrapped ? undefined : item.value}
        value={item.value}
        disabled={item.disabled}
        title={item.label}
        {...item.data}
        {...(reorder && !wrapped && { 'data-list-drag-row': item.value })}
        onPointerDown={onItemPointerDown && ((event) => onItemPointerDown(item.value, event))}
        onDoubleClick={onItemDoubleClick && (() => onItemDoubleClick(item.value))}
        className={cn(
          ROW_CLASS,
          'disabled:pointer-events-none',
          'data-[state=checked]:font-medium',
          wrapped
            ? // In the row's wrapper, which draws the hover and checked colours.
              'flex-1 pr-1 hover:bg-transparent'
            : cn(
                'disabled:opacity-50',
                'data-[state=checked]:bg-accent data-[state=checked]:text-accent-foreground',
                moving && 'opacity-40',
              ),
        )}
      >
        {item.icon}
        <span className="min-w-0 flex-1 truncate">{item.label}</span>
        {!wrapped && end !== undefined && (
          <span className="shrink-0 text-xs font-normal text-muted-foreground tabular-nums">
            {end}
          </span>
        )}
      </RadioGroupPrimitive.Item>
    )
    if (!wrapped) return radio
    const moves =
      reorder &&
      moveMenuEntries({
        index: place.index,
        count: place.count,
        onMove: (toIndex) => reorder.onMove([item.value], toIndex, place.groupId),
      })
    const menu = item.menu && <DialogSidebarMenu menu={item.menu} moves={moves || undefined} />
    const checked = item.value === value
    const add = item.add
    const row = (
      <div
        data-sidebar-item={item.value}
        data-state={checked ? 'checked' : 'unchecked'}
        {...(reorder && { 'data-list-drag-row': item.value })}
        // A disabled item does not drag.
        {...(item.disabled && { 'data-list-drag-ignore': '' })}
        className={cn(
          'group/tree-row flex h-7 min-w-0 items-center rounded-md pr-1 text-sm hover:bg-accent',
          checked && 'bg-accent font-medium text-accent-foreground',
          item.disabled && 'opacity-50',
          moving && 'opacity-40',
        )}
      >
        {radio}
        {!actions ? (
          end !== undefined && (
            <span className="shrink-0 text-xs font-normal text-muted-foreground tabular-nums">
              {end}
            </span>
          )
        ) : (
          <RowEndSwap
            text={
              end === undefined ? undefined : (
                <span className="font-normal tabular-nums">{end}</span>
              )
            }
            action={
              <>
                {add && (
                  <IconButton
                    size="icon-xs"
                    label={add.label}
                    disabled={add.disabled || item.disabled}
                    data-row-add
                    // Adds without checking the row or starting its drag.
                    onPointerDown={(event) => event.stopPropagation()}
                    onClick={(event) => {
                      event.stopPropagation()
                      add.onClick()
                    }}
                  >
                    <Plus />
                  </IconButton>
                )}
                {item.menu && <RowMenu label={item.menu.label}>{menu}</RowMenu>}
              </>
            }
          />
        )}
      </div>
    )
    return item.menu ? (
      <RowContextMenu key={item.value} items={menu}>
        {row}
      </RowContextMenu>
    ) : (
      <Fragment key={item.value}>{row}</Fragment>
    )
  }
  const renderRows = (group: DialogSidebarGroup, items: DialogSidebarItem<T>[]) => {
    const groupReorder = dialogSidebarReorderOf(group, reorder)
    const rows = (movingIds: ReadonlySet<string>) =>
      items.map((item, index) =>
        renderItem(
          item,
          { index, count: items.length, reorder: groupReorder, groupId: group.id },
          movingIds.has(item.value),
        ),
      )
    if (!groupReorder) return rows(new Set())
    const { onMove, canDrop } = groupReorder
    return (
      <ReorderList
        ids={items.map((item) => item.value)}
        handle={false}
        onMove={(movingIds, toIndex) => onMove(movingIds as T[], toIndex, group.id)}
        canDrop={canDrop && ((movingIds, toIndex) => canDrop(movingIds as T[], toIndex, group.id))}
        renderGhost={(id) => {
          const item = items.find((candidate) => candidate.value === id)
          return <DragCard key={id} icon={item?.icon} name={item?.label ?? id} />
        }}
        className="flex flex-col gap-px"
      >
        {({ movingIds, dragging }) => rows(dragging ? movingIds : new Set())}
      </ReorderList>
    )
  }
  const renderGroup = (
    { group, items }: { group: DialogSidebarGroup; items: DialogSidebarItem<T>[] },
    index: number,
  ) => (
    <div
      key={group.id || `group-${index}`}
      role="group"
      aria-label={group.label ?? group.ariaLabel}
      {...group.dropProps}
      className={cn(
        'flex flex-col gap-px',
        // 12 px under every group but a closed collapsing one: closed headings sit flush, an open
        // group keeps the space as padding under its last row (TDQ1); none under the last.
        !closedGroup(group) && 'pb-3 last:pb-0',
        group.pinBottom && index === 0 && 'mt-auto',
        group.dropProps?.className,
      )}
    >
      {group.label && (group.collapse || group.titleContent || group.actions) ? (
        <div className="group/tree-row flex min-w-0 items-center" data-sidebar-group={group.id}>
          {group.titleContent ? (
            <div className="flex h-6 min-w-0 flex-1 items-center gap-2 px-1 text-xs [&_svg]:size-4 [&_svg]:shrink-0 [&_svg]:text-muted-foreground">
              {group.collapse && (group.collapse.open ? <ChevronDown /> : <ChevronRight />)}
              <div className="min-w-0 flex-1">{group.titleContent}</div>
            </div>
          ) : group.collapse ? (
            <button
              type="button"
              aria-expanded={group.collapse.open}
              data-sidebar-group-toggle={group.id}
              className={cn(ROW_CLASS, 'h-6 flex-1 px-1 text-xs font-medium text-muted-foreground')}
              onClick={() => group.collapse?.onOpenChange(!group.collapse.open)}
            >
              {group.collapse.open ? <ChevronDown /> : <ChevronRight />}
              <span className="min-w-0 flex-1 truncate">{group.label}</span>
              {group.collapse.count !== undefined && (
                <span className="shrink-0 tabular-nums">{group.collapse.count}</span>
              )}
            </button>
          ) : (
            <div className="min-w-0 flex-1 truncate px-2 text-xs font-medium text-muted-foreground">
              {group.label}
            </div>
          )}
          {group.actions && <div className="flex shrink-0 items-center">{group.actions}</div>}
        </div>
      ) : (
        group.label && (
          <div aria-hidden className="px-2 pb-1 text-xs font-medium text-muted-foreground">
            {group.label}
          </div>
        )
      )}
      {(group.collapse?.open ?? true) && items.length > 0 && renderRows(group, items)}
    </div>
  )
  return (
    <nav ref={navRef} aria-label={ariaLabel} className={cn('flex flex-col', className)}>
      {/* The app's ScrollArea with a thin bar (DIALOG_SIDEBAR_SCROLLBAR), as the pane's. */}
      <ScrollArea
        className="min-h-0 flex-1"
        viewportClassName="h-full"
        scrollbarClassName={DIALOG_SIDEBAR_SCROLLBAR}
      >
        <RadioGroupPrimitive.Root
          aria-label={listLabel ?? ariaLabel}
          value={value}
          onValueChange={(next) => onValueChange(next as T)}
          orientation="vertical"
          className="flex flex-1 flex-col p-2"
        >
          {top.map(renderGroup)}
          {bottom.map(renderGroup)}
          {addActions.length > 0 && (
            // One block under the pinned groups, pushed to the foot when there are none; 12 px
            // above it after a closed group too.
            <div
              className={cn(
                'flex flex-col gap-px',
                lastGroup && closedGroup(lastGroup) && 'pt-3',
                bottom.length === 0 && 'mt-auto',
              )}
            >
              {addRows}
            </div>
          )}
        </RadioGroupPrimitive.Root>
      </ScrollArea>
      {footer}
      {phoneBar?.host &&
        createPortal(
          <DialogSidebarPhoneBar
            aria-label={listLabel ?? ariaLabel}
            items={items}
            groups={groups}
            value={value}
            onValueChange={onValueChange}
            addAction={addAction}
            picker={phoneBar.picker}
          />,
          phoneBar.host,
        )}
    </nav>
  )
}

/**
 * The search bar at the top of a dialog's sidebar (Projects, Fields, Company directory): the app's
 * sidebar search, a 12px icon before the text, 30px high over a rule. The caller filters the items.
 * `filter`: a short `DialogSidebarFilter inSearch` at the field's right end (All, 3D, 2D).
 */
export function DialogSidebarSearch({
  label,
  placeholder,
  value,
  onChange,
  testId,
  filter,
}: {
  label: string
  placeholder: string
  value: string
  onChange: (value: string) => void
  testId?: string
  filter?: ReactNode
}) {
  return (
    <InputGroup className="h-[30px] shrink-0 rounded-none border-0 border-b border-border bg-transparent shadow-none focus-within:border-border dark:focus-within:border-border dark:border-border dark:bg-transparent">
      <InputGroupAddon align="inline-start" className="pl-2 text-muted-foreground">
        <Search size={12} aria-hidden />
      </InputGroupAddon>
      <InputGroupInput
        aria-label={label}
        placeholder={placeholder}
        className="px-2 text-xs sm:text-xs"
        value={value}
        data-testid={testId}
        onChange={(event) => onChange(event.target.value)}
      />
      <SearchClearButton value={value} />
      {filter && <InputGroupAddon>{filter}</InputGroupAddon>}
    </InputGroup>
  )
}

/**
 * The filter under a dialog sidebar's search (Projects' Saved in, Fields' filter): a transparent
 * select across the sidebar, 30px high over a rule. `children`: its items. `inSearch`: only as wide
 * as its value, for the search field's `filter`.
 */
export function DialogSidebarFilter<T extends string>({
  label,
  value,
  onValueChange,
  testId,
  inSearch = false,
  children,
}: {
  label: string
  value: T
  onValueChange: (value: T) => void
  testId?: string
  inSearch?: boolean
  children: ReactNode
}) {
  const select = (
    <Select value={value} onValueChange={(next) => onValueChange(next as T)}>
      <SelectTrigger
        size="xs"
        variant="transparent"
        aria-label={label}
        data-testid={testId}
        className={inSearch ? 'w-auto gap-1' : 'w-full'}
      >
        <SelectValue />
      </SelectTrigger>
      <SelectContent align={inSearch ? 'end' : undefined}>{children}</SelectContent>
    </Select>
  )
  if (inSearch) return select
  return (
    <div className="flex h-[30px] shrink-0 items-center border-b border-border px-1">{select}</div>
  )
}

/** The sidebar's entries as a select, for narrow screens (inside the pane's search field). */
export function DialogSidebarSelect<T extends string>({
  'aria-label': ariaLabel,
  items,
  value,
  onValueChange,
  placeholder,
  groups,
}: {
  'aria-label': string
  items: readonly DialogSidebarItem<T>[]
  /** Headings over the items of each `group`, where two groups name an item alike (Settings). */
  groups?: readonly { id: string; label: string }[]
  /** The checked item; one matching none (`''`) shows `placeholder` (nothing selected, TD15). */
  value: T
  onValueChange: (value: T) => void
  placeholder?: string
}) {
  const option = (item: DialogSidebarItem<T>) => (
    <SelectItem key={item.value} value={item.value} disabled={item.disabled}>
      {item.label}
    </SelectItem>
  )
  return (
    <Select value={value} onValueChange={(next) => onValueChange(next as T)}>
      <SelectTrigger
        variant="transparent"
        aria-label={ariaLabel}
        className="h-full w-auto max-w-40 gap-1 rounded-none pl-2"
      >
        <SelectValue placeholder={placeholder} />
      </SelectTrigger>
      <SelectContent>
        {groups
          ? groups.map((group) => (
              <SelectGroup key={group.id}>
                <SelectLabel>{group.label}</SelectLabel>
                {items.filter((item) => item.group === group.id).map(option)}
              </SelectGroup>
            ))
          : items.map(option)}
      </SelectContent>
    </Select>
  )
}

/**
 * The sidebar column of a sidebar + content dialog: a line on its right that is a drag handle
 * (`role="separator"`; ←/→ step 16 px, a double-click goes back to the default), width from 160 to
 * 360 px (176 px, the former `w-44`, by default) and never more than half the dialog. The width is
 * remembered per `resizeId` in local storage; without one it holds while the dialog is open. Hidden
 * below 40rem (`sm`), where the dialog shows its `DialogSidebarSelect` instead, so there is no
 * handle there either.
 */
export function DialogSidebarColumn({
  resizeId,
  label = 'Resize sidebar',
  className,
  collapsed = false,
  transition = DIALOG_SPRING,
  children,
}: {
  resizeId?: string
  /** The handle's accessible name. */
  label?: string
  className?: string
  /**
   * Slid out to the left (a full-width subpage, `DialogSidebarSubpage` `fullWidth`): a negative
   * left margin of its own width, so the pane beside it takes the room; inert meanwhile.
   */
  collapsed?: boolean
  /** The slide's transition (the dialog spring; none under reduced motion). */
  transition?: object
  children: ReactNode
}) {
  const columnRef = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(() => readDialogSidebarWidth(resizeId))
  const [draft, setDraft] = useState<number | null>(null)
  const containerWidth = () => columnRef.current?.parentElement?.clientWidth ?? 0
  const commit = (next: number) => {
    const clamped = clampDialogSidebarWidth(next, containerWidth())
    setWidth(clamped)
    storeDialogSidebarWidth(resizeId, clamped)
  }
  const latest = useRef(commit)
  latest.current = commit
  const [drag] = useState(() =>
    createDockResizeDrag(
      () => ({
        side: 'left',
        minWidth: DIALOG_SIDEBAR_MIN_WIDTH,
        maxWidth: dialogSidebarMaxWidth(containerWidth()),
      }),
      setDraft,
      (next) => latest.current(next),
    ),
  )
  const shown = draft ?? width
  // Its drawn width (`max-w-1/2` may hold it under `shown`) and the rule on its right.
  const out = (columnRef.current?.offsetWidth || shown + 1) * -1
  return (
    <motion.div
      ref={columnRef}
      data-slot="dialog-sidebar-column"
      data-collapsed={collapsed || undefined}
      className={cn('relative hidden max-w-1/2 shrink-0 border-r sm:flex', className)}
      style={{ width: shown }}
      initial={false}
      animate={{ marginLeft: collapsed ? out : 0 }}
      transition={transition}
      inert={collapsed}
      aria-hidden={collapsed || undefined}
    >
      {children}
      <div
        role="separator"
        aria-label={label}
        aria-orientation="vertical"
        aria-valuenow={shown}
        aria-valuemin={DIALOG_SIDEBAR_MIN_WIDTH}
        aria-valuemax={DIALOG_SIDEBAR_MAX_WIDTH}
        tabIndex={0}
        data-slot="dialog-sidebar-handle"
        data-resizing={draft !== null || undefined}
        // Centred on the column's right rule, where its line shows.
        className={cn(
          'absolute inset-y-0 -right-[2px] z-10 w-[5px] touch-none cursor-col-resize',
          RESIZE_HANDLE_X,
        )}
        onKeyDown={(event) => {
          if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
            event.preventDefault()
            commit(
              width + (event.key === 'ArrowRight' ? DIALOG_SIDEBAR_STEP : -DIALOG_SIDEBAR_STEP),
            )
          }
        }}
        onDoubleClick={() => commit(DIALOG_SIDEBAR_DEFAULT_WIDTH)}
        onPointerDown={(event) => {
          if (event.button !== 0) return
          event.preventDefault()
          drag.start(event.clientX, width)
          event.currentTarget.setPointerCapture(event.pointerId)
        }}
        onPointerMove={(event) => {
          if (drag.active && event.currentTarget.hasPointerCapture(event.pointerId))
            drag.move(event.clientX)
        }}
        onPointerUp={(event) => {
          drag.end()
          if (event.currentTarget.hasPointerCapture(event.pointerId))
            event.currentTarget.releasePointerCapture(event.pointerId)
        }}
        onLostPointerCapture={() => drag.end()}
      />
    </motion.div>
  )
}

/**
 * The body of a sidebar + content dialog, as the Design library lays it out (full bleed in a
 * `DocumentDialog size="3xl"`): `sidebar` in a `DialogSidebarColumn` (resizable, remembered per
 * `resizeId`; hidden below 40rem, where `narrowSidebar`, usually a `DialogSidebarSelect`, sits in
 * the header), and the pane:
 * a 30px header with `header` (a title or breadcrumb), `actions` (buttons drawn as the tile
 * toolbar's flush segments, `TileToolbar`) and the search field, then `children` in a `ScrollArea`.
 * The actions and search scroll sideways with the toolbar's chevrons (`ToolbarScroll`) when the pane
 * is too narrow for them.
 * `overlay` is drawn over the pane's foot (a `RowSelectionBar`).
 *
 * The pane holds the drill-in (TD8): `DialogSidebarSubpages` in `children` register with `drill`
 * (the dialog's `useDialogSidebarDrill`, whose `onEscapeKeyDown` the dialog takes; without one the
 * pane keeps its own and Escape closes the dialog). With a drill open, or with `crumb` (the checked
 * sidebar item's name, "Walls"), the header draws the crumbs in place of `header`: a back button,
 * `crumbPrefix`, `crumb` (popping every drill), then one crumb per open drill
 * (`Walls › Brick cavity › Parameters`).
 *
 * Full width: while an open subpage has `fullWidth`, the sidebar slides out to the left; the base
 * crumb stays a plain crumb back to the checked item's page. Given a `size`, the pane is that wide
 * (put it in a `DialogContent size="content"` card, as `DialogNavPages`) and springs to an open
 * subpage's `size` and back. Both move with the app's dialog spring (`DIALOG_SPRING`), at once
 * under reduced motion and on open.
 */
/**
 * On a phone, where the sidebar is not drawn, the place in the pane's bar that the `DialogSidebar`
 * fills with what only it has (`DialogSidebarPhoneBar`): its add actions, and its list as a
 * `picker` when the pane has no `narrowSidebar`. None when that is a `DialogSidebarNarrow`, which
 * draws both.
 */
const DialogSidebarPhoneBarContext = createContext<{
  host: HTMLElement | null
  picker: boolean
} | null>(null)

/** Portal target at the foot of `DialogSidebarPane` so child pages can render a pinned `RowSelectionBar`. */
const DialogPaneOverlayHostContext = createContext<HTMLDivElement | null>(null)

/**
 * Renders `children` (typically a `RowSelectionBar`) pinned over the foot of the enclosing
 * `DialogSidebarPane` so it does not scroll with the list. Falls back to inline rendering if used
 * outside a `DialogSidebarPane`.
 */
export function DialogPaneOverlay({ children }: { children: ReactNode }) {
  const host = useContext(DialogPaneOverlayHostContext)
  if (!children) return null
  return host ? createPortal(children, host) : <>{children}</>
}

export function DialogSidebarPane({
  sidebar,
  resizeId,
  narrowSidebar,
  header,
  actions,
  search,
  children,
  overlay,
  className,
  contentClassName = 'px-3 py-1.5',
  drill,
  crumb,
  crumbPrefix,
  rootCrumb,
  size,
}: {
  sidebar: ReactNode
  /** Remembers the sidebar's width per dialog (`DialogSidebarColumn`); without one, while open. */
  resizeId?: string
  narrowSidebar?: ReactNode
  header?: ReactNode
  actions?: ReactNode
  search?: { value: string; onChange: (value: string) => void; label: string; placeholder?: string }
  children: ReactNode
  overlay?: ReactNode
  className?: string
  contentClassName?: string
  /** The drill stack (`useDialogSidebarDrill`), held by the dialog for its Escape. */
  drill?: DialogSidebarDrillStack
  /** The header's base crumb: the checked sidebar item ("Walls"). */
  crumb?: string
  /** Before the base crumb, muted (Settings' section heading, "Acme Builders ›"). */
  crumbPrefix?: ReactNode
  /**
   * The first crumb, always clickable: the dialog's name ("Types"), clearing the sidebar's
   * selection. Shown alone, in bold, while nothing is selected (`crumb` undefined).
   */
  rootCrumb?: DialogSidebarRootCrumb
  /**
   * The pane's width (the dialog's, in a `size="content"` card); an open subpage's `size` springs
   * it wider. Without one the pane fills its card.
   */
  size?: DialogSize
}) {
  const [overlayHost, setOverlayHost] = useState<HTMLDivElement | null>(null)
  const [phoneBarHost, setPhoneBarHost] = useState<HTMLDivElement | null>(null)
  const phoneBar =
    usePhone() && !(isValidElement(narrowSidebar) && narrowSidebar.type === DialogSidebarNarrow)
  const own = useDialogSidebarDrill()
  const stack = drill ?? own
  const drills = useSyncExternalStore(stack.subscribe, stack.get, stack.get)
  const drilled = drills.length > 0
  const layout = dialogSidebarDrillLayout(drills)
  const fullWidth = layout.fullWidth
  const crumbs = drilled || crumb !== undefined || !!rootCrumb
  const transition = useDialogSpring()
  const width = size && dialogSizeRem[layout.size ?? size]
  return (
    <DialogSidebarDrillProvider stack={stack}>
      <motion.div
        data-slot="dialog-sidebar-pane"
        data-full-width={fullWidth || undefined}
        className={cn(
          'flex h-[min(60vh,26rem)] min-h-0',
          // Below `sm` the card is the screen's width (`size="content"`) and the pane fills it.
          width !== undefined && 'overflow-hidden max-sm:w-full! max-sm:max-w-full!',
          className,
        )}
        initial={false}
        style={width === undefined ? undefined : { maxWidth: '95vw' }}
        animate={width === undefined ? undefined : { width: `${width}rem` }}
        transition={transition}
      >
        <DialogSidebarColumn
          resizeId={resizeId}
          className="flex-col [&>nav]:min-h-0 [&>nav]:flex-1"
          collapsed={fullWidth}
          transition={transition}
        >
          <DialogSidebarPhoneBarContext.Provider
            value={phoneBar ? { host: phoneBarHost, picker: !narrowSidebar } : null}
          >
            {sidebar}
          </DialogSidebarPhoneBarContext.Provider>
        </DialogSidebarColumn>
        <div className="relative flex min-w-0 flex-1 flex-col">
          {(header || crumbs || actions || search || narrowSidebar || phoneBar) && (
            <div className="flex h-[30px] shrink-0 items-center gap-2 border-b pl-2">
              {narrowSidebar && !search && <div className="h-full sm:hidden">{narrowSidebar}</div>}
              {phoneBar && (
                <div
                  ref={setPhoneBarHost}
                  data-slot="dialog-sidebar-phone-bar"
                  className="flex h-full shrink-0 items-center empty:hidden sm:hidden"
                />
              )}
              <div
                className={cn(
                  'flex min-w-0 flex-1 items-center gap-1 truncate text-xs',
                  // The crumbs keep a little room when the tools scroll; a bare strip gives it all.
                  (crumbs || header) && (actions || search) && 'min-w-20',
                )}
              >
                {crumbs ? (
                  <DialogSidebarDrillCrumbs
                    stack={stack}
                    crumb={crumb}
                    prefix={crumbPrefix}
                    root={rootCrumb}
                    header={header}
                  />
                ) : (
                  header
                )}
              </div>
              {(actions || search) && (
                // Too wide for the pane, the tools scroll sideways with the toolbar's chevrons.
                <ToolbarScroll
                  className="grid-toolbar-scroll dialog-sidebar-pane-toolbar-scroll"
                  contentClassName="grid-toolbar-scroll-content"
                  labels={{ left: 'Scroll the tools left', right: 'Scroll the tools right' }}
                >
                  {actions && (
                    <div className={cn('flex h-full items-stretch', TILE_TOOLBAR_SEGMENTS_CLASS)}>
                      {actions}
                    </div>
                  )}
                  {search && (
                    <InputGroup className="h-full w-36 rounded-none border-0 border-l border-border bg-transparent shadow-none focus-within:border-border dark:focus-within:border-border max-sm:w-48 sm:w-40 dark:border-border dark:bg-transparent">
                      <InputGroupInput
                        aria-label={search.label}
                        className="px-2 text-xs sm:text-xs"
                        placeholder={search.placeholder ?? 'Search…'}
                        value={search.value}
                        onChange={(event) => search.onChange(event.target.value)}
                      />
                      <SearchClearButton value={search.value} />
                      {narrowSidebar && (
                        <InputGroupAddon className="sm:hidden">{narrowSidebar}</InputGroupAddon>
                      )}
                    </InputGroup>
                  )}
                </ToolbarScroll>
              )}
            </div>
          )}
          <ScrollArea
            className="min-h-0 flex-1"
            viewportClassName="h-full"
            scrollbarClassName={DIALOG_SIDEBAR_SCROLLBAR}
          >
            <DialogPaneOverlayHostContext.Provider value={overlayHost}>
              <div className={cn(NESTED_SCROLL_CHAINS, contentClassName)}>{children}</div>
            </DialogPaneOverlayHostContext.Provider>
          </ScrollArea>
          {overlay}
          <div ref={setOverlayHost} className="contents" />
        </div>
      </motion.div>
    </DialogSidebarDrillProvider>
  )
}

/**
 * The pane's transition: the app's dialog spring, none under reduced motion and until the first
 * frame has drawn (a dialog opening on a full-width subpage starts there, without a spring).
 */
function useDialogSpring(): object {
  const reduce = useReducedMotion() ?? false
  const [settled, setSettled] = useState(false)
  const tile = useTileWindow()
  useEffect(() => {
    const win = tile.window
    const frame = win.requestAnimationFrame(() => setSettled(true))
    return () => win.cancelAnimationFrame(frame)
  }, [tile])
  return settled && !reduce ? DIALOG_SPRING : { duration: 0 }
}
