/**
 * `SelectionTree`: a selection listed as kind rows, an optional type row level and item rows, built
 * on `TreeRow` and `TreeRowList`.
 * - *Membership* mode (the status bar menu): tri-state checkboxes add items to the selection or
 *   drop them.
 * - *Category* mode (the category filters): a kind row is a single choice; a kind with items
 *   expands when the caller can narrow the selection (`onNarrow`), and an item click narrows it.
 *   Without `onNarrow` the kinds are plain rows (the Estimator's filter has no items anyway).
 * Expansion lives in the component, so it is kept while the popover holding it stays open and
 * starts again from `defaultExpanded` when it reopens. Long item lists are virtualized.
 * Keys: ↑/↓, Home/End move between rows (and the footer's buttons), → expands, ← collapses,
 * Enter/Space act as a click; ↓ in the search field goes to the first row.
 */
import { Check } from 'lucide-react'
import { type KeyboardEvent, type ReactNode, useMemo, useRef, useState } from 'react'
import type { ActionCapability } from '../../editor/actions/action-capability'
import { Input } from '../components/input'
import {
  menuCheckIndicatorStyles,
  menuItemStyles,
  menuSeparatorStyles,
  menuVariants,
} from '../components/menu-styles'
import { RowHoverActions, TreeRow } from '../components/tree-row'
import { COMPACT_ROWS_VIRTUALIZE, TreeRowList } from '../components/tree-row-list'
import { TypeIcon } from '../icons/type-icons'
import { cn } from '../lib/utils'
import {
  allTreeItems,
  buildSelectionTree,
  checkState,
  defaultExpanded,
  filterSelectionTree,
  showsSearch,
  type SelectionTreeKindNode,
  type SelectionTreeTypeNode,
} from './model'
import type { SelectionTreeItem, SelectionTreeKind } from './types'

interface SelectionTreeBaseProps<V extends string> {
  kinds: readonly SelectionTreeKind<V>[]
  /** Pre-highlights item `id` while its row is hovered or focused; null when it leaves (SP5). */
  onHover?: (id: string | null) => void
  /** Under the rows, inside the tree's keyboard navigation (the menu's Delete and Clear). */
  footer?: ReactNode
  className?: string
}

export interface SelectionTreeMembershipProps<V extends string = string>
  extends SelectionTreeBaseProps<V> {
  mode: 'membership'
  selected: ReadonlySet<string>
  onToggle: (ids: readonly string[], selected: boolean) => void
  /** Replaces the selection with just `ids` (hover "Only" action on a kind or type row). */
  onOnly?: (ids: readonly string[]) => void
}

export interface SelectionTreeCategoryProps<V extends string = string>
  extends SelectionTreeBaseProps<V> {
  mode: 'category'
  value: V
  onChoose: (value: V) => void
  /** Narrows the selection to item `id`; absent: kind rows do not expand. */
  onNarrow?: (id: string) => void
}

export interface SelectionTreeUnifiedProps<V extends string = string>
  extends SelectionTreeBaseProps<V> {
  mode: 'unified'
  value: V
  onChoose: (value: V) => void
  selected: ReadonlySet<string>
  onToggle: (ids: readonly string[], selected: boolean) => void
  /** Replaces the selection with just `ids` (hover "Only" action on a kind or type row). */
  onOnly?: (ids: readonly string[]) => void
}

export type SelectionTreeProps<V extends string = string> =
  | SelectionTreeMembershipProps<V>
  | SelectionTreeCategoryProps<V>
  | SelectionTreeUnifiedProps<V>

/** A row the arrow keys stop on: a row's title button, or a footer button marked with it. */
export const SELECTION_TREE_NAV_ATTRIBUTE = 'data-selection-tree-nav'
const NAV_SELECTOR = `[data-selection-tree-row] button[aria-pressed], [${SELECTION_TREE_NAV_ATTRIBUTE}]`

export function SelectionTree<V extends string = string>(props: SelectionTreeProps<V>) {
  const { kinds, onHover, footer, className } = props
  const tree = useMemo(() => buildSelectionTree(kinds), [kinds])
  const [expanded, setExpanded] = useState(() => defaultExpanded(tree))
  const [query, setQuery] = useState('')
  const filtered = useMemo(() => filterSelectionTree(tree, query), [tree, query])
  const searching = !!query.trim()
  const isOpen = (key: string) => (searching ? filtered.expanded.has(key) : expanded.has(key))
  const setOpen = (key: string, open: boolean) => {
    if (searching) return
    setExpanded((current) => {
      if (current.has(key) === open) return current
      const next = new Set(current)
      if (open) next.add(key)
      else next.delete(key)
      return next
    })
  }
  const root = useRef<HTMLDivElement>(null)
  const search = showsSearch(tree)
  const hasCheckboxes = props.mode === 'membership' || props.mode === 'unified'
  const onOnly = hasCheckboxes ? props.onOnly : undefined
  const allItems = useMemo(() => allTreeItems(tree), [tree])
  const allIds = useMemo(() => allItems.map((item) => item.id), [allItems])
  const kindsWithItemsCount = useMemo(
    () => tree.filter((kind) => kind.items.length > 0).length,
    [tree],
  )
  const expandable = (kind: SelectionTreeKindNode<V>) =>
    !!kind.items.length && (hasCheckboxes || !!props.onNarrow)

  const onlyAction = (ids: readonly string[], label: string) =>
    onOnly ? (
      <RowHoverActions>
        <button
          type="button"
          data-selection-tree-only=""
          aria-label={`Only ${label}`}
          className="rounded px-1.5 py-0.5 font-medium text-[11px] text-muted-foreground hover:bg-primary/10 hover:text-foreground focus-visible:outline-1 focus-visible:-outline-offset-1 focus-visible:outline-ring"
          onPointerDown={(event) => event.stopPropagation()}
          onClick={(event) => {
            event.stopPropagation()
            onOnly(ids)
          }}
        >
          Only
        </button>
      </RowHoverActions>
    ) : undefined

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const container = root.current
    if (!container || event.altKey || event.metaKey || event.ctrlKey) return
    const target = event.target as HTMLElement
    const inSearch = target.tagName === 'INPUT'
    const stops = [...container.querySelectorAll<HTMLElement>(NAV_SELECTOR)].filter(
      (element) => !element.closest('[aria-hidden="true"]'),
    )
    const at = stops.findIndex((element) => element === target || element.contains(target))
    const row = target.closest<HTMLElement>('[data-selection-tree-row]')
    const key = row?.dataset.selectionTreeKey
    const focus = (index: number) => stops[Math.max(0, Math.min(stops.length - 1, index))]?.focus()
    switch (event.key) {
      case 'ArrowDown':
        if (inSearch) focus(0)
        else focus(at < 0 ? 0 : at + 1)
        break
      case 'ArrowUp':
        if (inSearch) return
        if (at <= 0) container.querySelector<HTMLInputElement>('input')?.focus()
        else focus(at - 1)
        break
      case 'Home':
        if (inSearch) return
        focus(0)
        break
      case 'End':
        if (inSearch) return
        focus(stops.length - 1)
        break
      case 'ArrowRight':
      case 'ArrowLeft':
        if (inSearch || !key || row?.dataset.selectionTreeExpandable === undefined) return
        setOpen(key, event.key === 'ArrowRight')
        break
      default:
        return
    }
    // Handled here: the editor's own keys (nudging, view keys) must not see it.
    event.preventDefault()
    event.stopPropagation()
  }

  const rowProps = (key: string, canExpand: boolean) => ({
    'data-selection-tree-row': '',
    'data-selection-tree-key': key,
    ...(canExpand ? { 'data-selection-tree-expandable': '' } : {}),
  })

  const itemRow = (item: SelectionTreeItem, depth: number) => {
    const hover = onHover && ((active: boolean) => onHover(active ? item.id : null))
    if (props.mode === 'membership' || props.mode === 'unified') {
      const checked = props.selected.has(item.id)
      return (
        <TreeRow
          compact
          depth={depth}
          title={item.label}
          active={false}
          selectable
          selecting
          selected={checked}
          selectionLabel={item.label}
          toggleSelectionOnRowClick
          onSelectChange={(value) => props.onToggle([item.id], value)}
          onPreviewChange={hover}
          connector={false}
          rowProps={{ ...rowProps(item.id, false), 'data-selection-tree-item': item.id }}
        />
      )
    }
    const { onNarrow } = props
    return (
      <TreeRow
        compact
        depth={depth}
        title={item.label}
        active={false}
        onRowClick={onNarrow && (() => onNarrow(item.id))}
        onPreviewChange={hover}
        connector={false}
        rowProps={{ ...rowProps(item.id, false), 'data-selection-tree-item': item.id }}
      />
    )
  }

  const itemList = (items: readonly SelectionTreeItem[], depth: number) => (
    <TreeRowList
      items={[...items]}
      getKey={(item) => item.id}
      renderRow={(item) => itemRow(item, depth)}
      virtualize={COMPACT_ROWS_VIRTUALIZE}
    />
  )

  const typeRow = (type: SelectionTreeTypeNode, depth: number) => {
    const open = isOpen(type.key)
    const ids = type.items.map((item) => item.id)
    return (
      <TreeRow
        compact
        depth={depth}
        title={type.label}
        active={false}
        expandable
        isOpen={open}
        onToggleOpen={() => setOpen(type.key, !open)}
        connector={false}
        rowProps={rowProps(type.key, true)}
        {...(props.mode === 'membership' || props.mode === 'unified'
          ? {
              selectable: true,
              selecting: true,
              selected: checkState(type.items, props.selected),
              selectionLabel: type.label,
              toggleSelectionOnRowClick: true,
              onSelectChange: (value: boolean) => props.onToggle(ids, value),
              endActions: onlyAction(ids, type.label),
            }
          : {})}
      >
        {open && itemList(type.items, depth + 1)}
      </TreeRow>
    )
  }

  const kindRow = (kind: SelectionTreeKindNode<V>, depth = 0) => {
    const canExpand = expandable(kind)
    const open = canExpand && isOpen(kind.value)
    const children =
      open &&
      (kind.types
        ? kind.types.map((type) => typeRowWithKey(type, depth + 1))
        : itemList(kind.items, depth + 1))
    const expansion = canExpand
      ? { expandable: true, isOpen: open, onToggleOpen: () => setOpen(kind.value, !open) }
      : {}
    const kindTitle = (
      // The kind's icon beside its name: the row's lead holds the checkbox.
      <span className="inline-flex min-w-0 items-center gap-2">
        {kind.iconId && (
          <TypeIcon id={kind.iconId} className="size-4 shrink-0 text-muted-foreground" />
        )}
        <span className="truncate">{kind.label}</span>
      </span>
    )
    if (props.mode === 'membership') {
      const ids = kind.items.map((item) => item.id)
      return (
        <TreeRow
          compact
          title={kindTitle}
          ariaLabel={kind.label}
          active={false}
          selectable
          selecting
          selected={checkState(kind.items, props.selected)}
          selectionLabel={kind.label}
          toggleSelectionOnRowClick
          onSelectChange={(value) => props.onToggle(ids, value)}
          endActions={
            kindsWithItemsCount > 1 && ids.length > 0 ? onlyAction(ids, kind.label) : undefined
          }
          connector={false}
          rowClassName="font-medium"
          rowProps={{ ...rowProps(kind.value, canExpand), 'data-selection-tree-kind': kind.value }}
          {...expansion}
        >
          {children}
        </TreeRow>
      )
    }
    if (props.mode === 'unified') {
      const chosen = kind.value === props.value
      const isCommon = kind.items.length === 0
      const rowItems = isCommon ? allItems : kind.items
      const rowIds = isCommon ? allIds : kind.items.map((item) => item.id)
      return (
        <TreeRow
          compact
          depth={depth}
          title={kindTitle}
          ariaLabel={kind.label}
          active={chosen}
          selectable
          selecting
          selected={checkState(rowItems, props.selected)}
          selectionLabel={kind.label}
          toggleSelectionOnRowClick={false}
          onSelectChange={(checked) => props.onToggle(rowIds, checked)}
          onRowClick={() => props.onChoose(kind.value)}
          endActions={
            !isCommon && kindsWithItemsCount > 1 ? onlyAction(rowIds, kind.label) : undefined
          }
          trailing={
            chosen ? (
              <span className={menuCheckIndicatorStyles} aria-hidden="true">
                <Check />
              </span>
            ) : undefined
          }
          connector={false}
          rowClassName="font-medium"
          rowProps={{
            ...rowProps(kind.value, canExpand),
            ...(isCommon
              ? { 'data-selection-tree-common': '' }
              : { 'data-selection-tree-kind': kind.value }),
          }}
          {...expansion}
        >
          {children}
        </TreeRow>
      )
    }
    const chosen = kind.value === props.value
    const { onChoose } = props
    return (
      <TreeRow
        compact
        title={kind.label}
        icon={kind.iconId ? <TypeIcon id={kind.iconId} /> : undefined}
        active={chosen}
        onRowClick={() => onChoose(kind.value)}
        connector={false}
        rowProps={{ ...rowProps(kind.value, canExpand), 'data-selection-tree-kind': kind.value }}
        trailing={
          chosen ? (
            <span className={menuCheckIndicatorStyles} aria-hidden="true">
              <Check />
            </span>
          ) : undefined
        }
        {...expansion}
      >
        {children}
      </TreeRow>
    )
  }
  const typeRowWithKey = (type: SelectionTreeTypeNode, depth: number) => (
    <div key={type.key} className="contents">
      {typeRow(type, depth)}
    </div>
  )

  const hasRootAll =
    props.mode === 'unified' &&
    !searching &&
    filtered.kinds.length > 1 &&
    filtered.kinds[0].items.length === 0

  const renderUnifiedRootAll = () => {
    if (props.mode !== 'unified') return null
    const rootAll = filtered.kinds[0]
    const childKinds = filtered.kinds.slice(1)
    const chosen = rootAll.value === props.value
    const open = isOpen(rootAll.value)
    return (
      <TreeRow
        compact
        depth={0}
        title={rootAll.label}
        ariaLabel={rootAll.label}
        active={chosen}
        selectable
        selecting
        selected={checkState(allItems, props.selected)}
        selectionLabel={rootAll.label}
        toggleSelectionOnRowClick={false}
        onSelectChange={(checked) => props.onToggle(allIds, checked)}
        onRowClick={() => props.onChoose(rootAll.value)}
        trailing={
          chosen ? (
            <span className={menuCheckIndicatorStyles} aria-hidden="true">
              <Check />
            </span>
          ) : undefined
        }
        expandable
        isOpen={open}
        onToggleOpen={() => setOpen(rootAll.value, !open)}
        connector={false}
        rowClassName="font-medium"
        rowProps={{ ...rowProps(rootAll.value, true), 'data-selection-tree-common': '' }}
      >
        {open && (
          <TreeRowList
            items={childKinds}
            getKey={(kind) => kind.value}
            renderRow={(kind) => kindRow(kind, 1)}
          />
        )}
      </TreeRow>
    )
  }

  return (
    <div ref={root} className={cn('flex min-h-0 flex-col', className)} onKeyDown={onKeyDown}>
      {search && (
        <div className="shrink-0 p-1">
          <Input
            type="search"
            size="sm"
            value={query}
            placeholder="Search"
            aria-label="Search the selection"
            onChange={(event) => setQuery(event.target.value)}
          />
        </div>
      )}
      <div className="max-h-80 min-h-0 overflow-y-auto" data-selection-tree="">
        {hasRootAll ? (
          renderUnifiedRootAll()
        ) : filtered.kinds.length ? (
          <TreeRowList
            items={filtered.kinds}
            getKey={(kind) => kind.value}
            renderRow={(kind) => kindRow(kind)}
          />
        ) : (
          <p className="px-2 py-1.5 text-muted-foreground text-xs">No matching items</p>
        )}
      </div>
      {footer}
    </div>
  )
}

/** A footer action of a selection menu or filter popover: a menu row the tree's arrow keys reach. */
function SelectionMenuAction({
  destructive,
  disabled,
  title,
  onClick,
  children,
}: {
  destructive?: boolean
  disabled?: boolean
  title?: string
  onClick?: () => void
  children: string
}) {
  return (
    <button
      type="button"
      role="menuitem"
      aria-disabled={disabled || undefined}
      data-disabled={disabled ? '' : undefined}
      title={title}
      {...{ [SELECTION_TREE_NAV_ATTRIBUTE]: '' }}
      className={cn(
        menuItemStyles,
        menuVariants({ variant: destructive ? 'destructive' : 'default' }),
        'w-full text-left hover:bg-accent/50',
      )}
      onClick={disabled ? undefined : onClick}
    >
      {children}
    </button>
  )
}

export interface SelectionMenuFooterProps {
  /** Number of currently selected items; disables actions when 0. */
  count: number
  deletion?: ActionCapability
  onDelete?: () => void
  onClear?: () => void
  /** Called before running an action (typically closes the containing popover). */
  onAction?: () => void
}

/** Separator + Delete selected + Clear selection inside a `SelectionTree`'s keyboard navigation. */
export function SelectionMenuFooter({
  count,
  deletion,
  onDelete,
  onClear,
  onAction,
}: SelectionMenuFooterProps) {
  if (!onDelete && !deletion && !onClear) return null
  const deleteAllowed = !!onDelete && (deletion ? deletion.allowed : true) && count > 0
  const deleteReason = deletion && !deletion.allowed ? deletion.reason : undefined
  return (
    <div role="menu" aria-label="Selection actions" className="flex flex-col">
      <div aria-hidden className={menuSeparatorStyles} />
      {(onDelete || deletion) && (
        <SelectionMenuAction
          destructive
          disabled={!deleteAllowed}
          title={deleteReason}
          onClick={() => {
            onAction?.()
            onDelete?.()
          }}
        >
          Delete selected
        </SelectionMenuAction>
      )}
      {onClear && (
        <SelectionMenuAction
          disabled={count === 0}
          onClick={() => {
            onAction?.()
            onClear()
          }}
        >
          Clear selection
        </SelectionMenuAction>
      )}
    </div>
  )
}
