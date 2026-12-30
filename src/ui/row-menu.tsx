import {
  ArrowDown,
  ArrowDownToLine,
  ArrowUp,
  ArrowUpToLine,
  Ellipsis,
  TextCursorInput,
  Trash2,
} from 'lucide-react'
import { createContext, type ReactNode, type RefObject, useContext, useRef } from 'react'
import { Button } from './components/button'
import {
  ContextMenu,
  ContextMenuCheckboxItem,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
  ContextMenuTrigger,
} from './components/context-menu'
import { useContextMenuGate } from './lib/context-menu-gate'
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from './components/dropdown-menu'
import { useLazyControl } from './components/lazy-control'
import { ROW_REVEAL_CLASS, RowHoverActions, useTreeRowOverlay } from './components/tree-row'
import { DisabledReasonIcon } from './disabled-reason-icon'
import { MenuShortcut } from '../shell/ui/help-menu-search'

/**
 * Which menu a row's entries are drawn in: its three-dot menu, or the context menu of a
 * right-click on the row (`RowContextMenu`). One list of entries serves both triggers.
 */
const RowMenuKind = createContext<'dropdown' | 'context'>('dropdown')

/** Set by an entry that moved the focus itself (`takesFocus`): the closing menu leaves it there. */
const RowMenuFocusTaken = createContext<RefObject<boolean> | null>(null)

/** An entry of a row menu given as data (`RowMenu` and `RowContextMenu` `entries`, `RowMenuEntries`). */
export interface RowMenuEntry {
  label: string
  icon: ReactNode
  /** Why the entry is unavailable: it is disabled and shows the reason beside its label. */
  reason?: string
  destructive?: boolean
  /** The entry moves the focus itself (Rename, into the name field): closing does not take it back. */
  takesFocus?: boolean
  /** The entry's key (`JH`), drawn as the menus draw shortcuts. */
  shortcut?: string
  onSelect: () => void
}

/**
 * The three-dot menu of a row (a sidebar tree row, a table row, a dialog sidebar item): its button
 * shows on row hover, keyboard focus in the row, while open and always on touch screens
 * (`ROW_REVEAL_CLASS` on the `group/tree-row` around it); `label` is its accessible name ("Item
 * actions Wall 1"). The menu is `entries` (a disabled entry shows its reason in a warning icon,
 * `DisabledReasonIcon`), or `children` built from `RowMenuItem`, `RowMenuSeparator`, `RowMenuSub`,
 * `RowMenuCheckboxItem`, `RowMenuRename`, `RowMenuDelete` and `RowMenuEntries`; both are rendered only while it is open,
 * `entries` first. `visible`: always shown (a pane header's menu, with no row to hover). In a
 * `TreeRow`'s line it takes no width and floats over the row's text when shown (`RowHoverActions`).
 * A hover-only one mounts its Radix menu on the first pointing, keyboard focus or press
 * (`useLazyControl`), a plain button of the same look and attributes standing in until then.
 */
export function RowMenu({
  label,
  disabled,
  visible,
  entries,
  children,
  icon,
}: {
  label: string
  disabled?: boolean
  visible?: boolean
  entries?: readonly RowMenuEntry[]
  children?: ReactNode
  /** The button's icon (default ⋯); a section header's + menu passes `Plus`. */
  icon?: ReactNode
}) {
  const focusTaken = useRef(false)
  // In a tree row's line the hover-only ⋯ floats over the row's text (RowHoverActions).
  const overlay = useTreeRowOverlay() && !visible
  // A hover-only ⋯ mounts its menu once pointed at, focused or pressed; until then a plain button
  // of the same look and name stands in. A shown one (a pane header's) is few.
  const lazy = useLazyControl({ opens: true, initial: visible ? 'live' : 'idle' })
  const buttonProps = {
    size: 'icon-xs',
    variant: 'ghost',
    'aria-label': label,
    title: visible ? label : undefined,
    disabled,
    'data-row-menu': true,
    className: visible ? undefined : ROW_REVEAL_CLASS,
    children: icon ?? <Ellipsis />,
  } as const
  if (!lazy.live) {
    const placeholder = (
      <Button
        {...buttonProps}
        // The closed trigger's own attributes, so the row reads and styles as with the menu.
        aria-haspopup="menu"
        aria-expanded={false}
        data-state="closed"
        data-row-menu-placeholder=""
        {...lazy.placeholderProps}
      />
    )
    return overlay ? <RowHoverActions>{placeholder}</RowHoverActions> : placeholder
  }
  const menu = (
    <DropdownMenu defaultOpen={lazy.open}>
      <DropdownMenuTrigger asChild>
        <Button {...buttonProps} ref={lazy.targetRef} />
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        // An entry that moved the focus keeps it there; a rename field an entry opened takes it.
        onCloseAutoFocus={(event) => {
          const field = document.querySelector<HTMLElement>('[data-rename-field]')
          if (focusTaken.current) event.preventDefault()
          focusTaken.current = false
          if (!field) return
          event.preventDefault()
          field.focus()
        }}
      >
        <RowMenuFocusTaken.Provider value={focusTaken}>
          {entries && <RowMenuEntries entries={entries} />}
          {children}
        </RowMenuFocusTaken.Provider>
      </DropdownMenuContent>
    </DropdownMenu>
  )
  return overlay ? <RowHoverActions>{menu}</RowHoverActions> : menu
}

/**
 * The row's menu at a right-click (or long press) on the row in `children`: `items` and `entries`
 * are the entries of its three-dot `RowMenu` (`entries` first), the same children or data. A field
 * inside the row (a rename) keeps the browser's own menu.
 */
export function RowContextMenu({
  items,
  entries,
  children,
}: {
  items?: ReactNode
  entries?: readonly RowMenuEntry[]
  children: ReactNode
}) {
  const root = useRef<HTMLDivElement>(null)
  useContextMenuGate(root, () => 'menu')
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <div ref={root}>{children}</div>
      </ContextMenuTrigger>
      {/* Focus stays where the entry puts it (Rename's field), not back on the row. */}
      <ContextMenuContent onCloseAutoFocus={(event) => event.preventDefault()}>
        <RowMenuKind.Provider value="context">
          {entries && <RowMenuEntries entries={entries} />}
          {items}
        </RowMenuKind.Provider>
      </ContextMenuContent>
    </ContextMenu>
  )
}

/**
 * `entries` drawn as `RowMenuItem`s, among a row menu's other children (`moveMenuEntries` after a
 * menu's own items). A disabled entry shows its reason in a warning icon with a tooltip.
 */
export function RowMenuEntries({ entries }: { entries: readonly RowMenuEntry[] }) {
  const focusTaken = useContext(RowMenuFocusTaken)
  return (
    <>
      {entries.map((entry) => (
        <RowMenuItem
          key={entry.label}
          variant={entry.destructive ? 'destructive' : undefined}
          disabled={!!entry.reason}
          onSelect={() => {
            if (focusTaken) focusTaken.current = !!entry.takesFocus
            entry.onSelect()
          }}
        >
          {entry.icon}
          {entry.label}
          <DisabledReasonIcon reason={entry.reason} className="ms-auto ps-2" />
          {entry.shortcut && <MenuShortcut shortcut={entry.shortcut} />}
        </RowMenuItem>
      ))}
    </>
  )
}

/**
 * The moves of row `index` of `count` (RO5, RO12): Move up, Move down, Move to top and Move to
 * bottom, always all four and in that order, disabled at the ends ("Already first", "Already
 * last") or by `reason` (a read-only list). `onMove(toIndex)` gets the row's index in the new
 * order (RO3); a step helper takes `toIndex - index`. Give them to `RowMenu` `entries`, or draw
 * them among children with `RowMenuEntries` (after a `RowMenuSeparator`).
 */
export function moveMenuEntries({
  index,
  count,
  onMove,
  reason,
}: {
  index: number
  count: number
  onMove: (toIndex: number) => void
  reason?: string
}): RowMenuEntry[] {
  const first = reason ?? (index <= 0 ? 'Already first' : undefined)
  const last = reason ?? (index >= count - 1 ? 'Already last' : undefined)
  return [
    { label: 'Move up', icon: <ArrowUp />, reason: first, onSelect: () => onMove(index - 1) },
    { label: 'Move down', icon: <ArrowDown />, reason: last, onSelect: () => onMove(index + 1) },
    { label: 'Move to top', icon: <ArrowUpToLine />, reason: first, onSelect: () => onMove(0) },
    {
      label: 'Move to bottom',
      icon: <ArrowDownToLine />,
      reason: last,
      onSelect: () => onMove(count - 1),
    },
  ]
}

/** An entry of a row menu, in the three-dot menu or the context menu it is drawn in. */
export function RowMenuItem({
  variant,
  disabled,
  title,
  onSelect,
  children,
  ...props
}: {
  variant?: 'default' | 'destructive'
  disabled?: boolean
  title?: string
  onSelect: () => void
  children: ReactNode
  'data-testid'?: string
}) {
  const context = useContext(RowMenuKind) === 'context'
  const Item = context ? ContextMenuItem : DropdownMenuItem
  return (
    <Item
      variant={variant}
      disabled={disabled}
      title={title}
      data-testid={props['data-testid']}
      // The context menu's entry runs after the menu closed, as the canvas menus' do.
      onSelect={context ? () => window.setTimeout(onSelect, 0) : onSelect}
    >
      {children}
    </Item>
  )
}

/**
 * A check box entry of a row menu, in the three-dot menu or the context menu it is drawn in.
 * `keepOpen`: a click leaves the menu open and `onSelect` runs at once, so several can be changed
 * in one visit; the box shows `checked`, which the caller answers from its state.
 */
export function RowMenuCheckboxItem({
  checked,
  keepOpen,
  disabled,
  title,
  onSelect,
  children,
  ...props
}: {
  checked: boolean
  keepOpen?: boolean
  disabled?: boolean
  title?: string
  onSelect: () => void
  children: ReactNode
  [dataAttribute: `data-${string}`]: string | undefined
}) {
  const context = useContext(RowMenuKind) === 'context'
  const Item = context ? ContextMenuCheckboxItem : DropdownMenuCheckboxItem
  return (
    <Item
      checked={checked}
      disabled={disabled}
      title={title}
      {...props}
      onSelect={(event) => {
        if (keepOpen) {
          event.preventDefault()
          onSelect()
        } else if (context) window.setTimeout(onSelect, 0)
        else onSelect()
      }}
    >
      {children}
    </Item>
  )
}

/**
 * A submenu of a row menu: `label` opens `children` (`RowMenuItem` entries) beside it.
 * `contentClassName`: the submenu's size, for a long list.
 */
export function RowMenuSub({
  label,
  disabled,
  contentClassName,
  children,
  ...props
}: {
  label: ReactNode
  disabled?: boolean
  contentClassName?: string
  children: ReactNode
  'data-testid'?: string
}) {
  return useContext(RowMenuKind) === 'context' ? (
    <ContextMenuSub>
      <ContextMenuSubTrigger disabled={disabled} {...props}>
        {label}
      </ContextMenuSubTrigger>
      <ContextMenuSubContent className={contentClassName}>{children}</ContextMenuSubContent>
    </ContextMenuSub>
  ) : (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger disabled={disabled} {...props}>
        {label}
      </DropdownMenuSubTrigger>
      <DropdownMenuSubContent className={contentClassName}>{children}</DropdownMenuSubContent>
    </DropdownMenuSub>
  )
}

/** A separator between a row menu's entries. */
export function RowMenuSeparator() {
  return useContext(RowMenuKind) === 'context' ? (
    <ContextMenuSeparator />
  ) : (
    <DropdownMenuSeparator />
  )
}

/** A row menu's Rename entry; `disabledReason` disables it and is its tooltip. */
export function RowMenuRename({
  label = 'Rename',
  disabled,
  disabledReason,
  onSelect,
}: {
  label?: string
  disabled?: boolean
  disabledReason?: string
  onSelect: () => void
}) {
  return (
    <RowMenuItem
      disabled={disabled || !!disabledReason}
      title={disabledReason}
      data-testid="row-menu-rename"
      onSelect={onSelect}
    >
      <TextCursorInput />
      {label}
    </RowMenuItem>
  )
}

/**
 * A row menu's Delete entry. `refusal` is asked when the menu opens: a reason disables the entry
 * and is shown under its label.
 */
export function RowMenuDelete({
  label,
  disabled,
  refusal,
  onSelect,
  ...props
}: {
  label: string
  disabled?: boolean
  refusal?: () => string | null
  onSelect: () => void
  'data-testid'?: string
}) {
  const reason = refusal?.() ?? null
  return (
    <RowMenuItem
      variant="destructive"
      disabled={disabled || !!reason}
      title={reason ?? undefined}
      data-testid={props['data-testid'] ?? 'row-menu-delete'}
      onSelect={onSelect}
    >
      <Trash2 />
      <span className="flex flex-col">
        {label}
        {reason && (
          <span className="max-w-56 whitespace-normal text-xs text-muted-foreground">{reason}</span>
        )}
      </span>
    </RowMenuItem>
  )
}
