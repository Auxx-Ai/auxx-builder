import { cva, type VariantProps } from 'class-variance-authority'
import { GripVertical } from 'lucide-react'
import type * as React from 'react'
import { Children, createContext, useContext, useEffect, useRef } from 'react'
import { AnimatedCollapsibleContent, CollapsibleChevron } from './collapsible'
import { LazyTooltip } from './lazy-control'
import { RowCheckbox } from './row-checkbox'
import { EXPAND_ROW_ATTRIBUTE } from '../lib/expand/scope'
import { cn } from '../lib/utils'
import { useRowHold } from './use-row-hold'

/** How a row's checkbox was clicked: with Shift, the list checks the range up to the row. */
export interface RowCheckModifiers {
  shift: boolean
}

/**
 * A row checkbox's handlers reporting Shift to `onSelectChange` (Radix's `onCheckedChange` has no
 * event): the click records it before the change. A Shift press does not select the page's text.
 */
export function useRowCheckHandlers(
  onSelectChange: ((selected: boolean, modifiers: RowCheckModifiers) => void) | undefined,
) {
  const shift = useRef(false)
  return {
    onPointerDown: (event: React.PointerEvent) => {
      if (event.shiftKey) event.preventDefault()
    },
    onClick: (event: React.MouseEvent) => {
      event.stopPropagation()
      shift.current = event.shiftKey
    },
    onKeyDown: (event: React.KeyboardEvent) => {
      shift.current = event.shiftKey
    },
    onCheckedChange: (checked: boolean | 'indeterminate') => {
      onSelectChange?.(checked === true, { shift: shift.current })
      shift.current = false
    },
  }
}

export interface TreeRowProps {
  titleContent?: React.ReactNode
  title?: React.ReactNode
  label?: React.ReactNode
  icon?: React.ReactNode
  secondary?: React.ReactNode
  /**
   * Where `secondary` sits: at the end of the title's space (default), or right after the title
   * (a section heading's count: "Pages 12"). An expandable row's always follows its title, with the
   * chevron after it.
   */
  secondaryPlacement?: 'end' | 'title'
  /** Classes of `secondary`'s box, which does not shrink by default (a long one: `min-w-0 shrink`). */
  secondaryClassName?: string
  actions?: React.ReactNode
  /**
   * Buttons at the row's end, after the chevron and before `trailing`: a hover-only ⋯ `RowMenu`
   * first (it floats over the row's text, `RowHoverActions`), then any permanent buttons, so those
   * keep to the edge (as in AuxxAI).
   */
  endActions?: React.ReactNode
  trailing?: React.ReactNode
  depth?: number
  compact?: boolean
  selectable?: boolean
  selecting?: boolean
  /** The checkbox (or a row click with `toggleSelectionOnRowClick`); `shift` for a range. */
  onSelectChange?: (selected: boolean, modifiers: RowCheckModifiers) => void
  selectionLabel?: string
  toggleSelectionOnRowClick?: boolean
  active?: boolean
  selected?: boolean | 'indeterminate'
  expandable?: boolean
  /**
   * Where the expand/collapse button sits in the row: before the icon, or (`end`) right after the
   * title and its `secondary`, before the row's end buttons (as in AuxxAI).
   */
  chevronPosition?: 'start' | 'end'
  isOpen?: boolean
  onToggleOpen?: () => void
  onClick?: React.MouseEventHandler<HTMLButtonElement>
  onRowClick?: () => void
  /** Geometry-agnostic transient feedback, shared by pointer hover and descendant keyboard focus. */
  onPreviewChange?: (active: boolean) => void
  onTitleClick?: () => void
  /** A double-click on the row's title (a rename in place). */
  onDoubleClick?: () => void
  children?: React.ReactNode
  className?: string
  rowClassName?: string
  /**
   * Draw the vertical line from this row's icon down through its nested rows (default true). Turn
   * it off on a heading row whose nested rows restart at `depth` 0.
   */
  connector?: boolean
  description?: string
  /**
   * Show `description` in a `SimpleTooltip` rather than the browser's own `title`, whose delay
   * cannot be set (a list in `ListTooltips`).
   */
  descriptionTooltip?: boolean
  /**
   * The accessible name of the row's button when its text does not say it (a group type's name
   * with its instance count: "Lift bay, 2 instances"); default: its text.
   */
  ariaLabel?: string
  /**
   * Attributes of the row's own line (the element holding the indent and the row, not the nested
   * rows): `data-*` hooks such as `data-list-drag-row`, so a caller needs no wrapper per row.
   */
  rowProps?: TreeRowLineProps
  /**
   * Attributes of the row's outer element, which holds its line and its nested rows (an
   * `ExpandScopeProps`: a row that is a list of its own to the expand keys).
   */
  rootProps?: Readonly<Record<`data-${string}`, string | undefined>>
  /**
   * The row's id to the expand and collapse keys (`ExpandNode.id`), on a row that can have children:
   * focused, it targets its own subtree. A leaf needs none: focused, it leaves the whole list.
   */
  expandId?: string
  /**
   * The row cannot be chosen now: `aria-disabled` on its button, its check box disabled, no hover
   * fill, no row or title click, muted text. `description` (the tooltip) should say why. Expanding
   * and the `actions`/`trailing` slot are the caller's.
   */
  disabled?: boolean
  /**
   * The row's selection cannot change now (while a job runs): its check box is disabled but keeps
   * its state, and a row click opens or clicks the row instead of selecting it. Unlike `disabled`,
   * the row's text is not muted and it still opens.
   */
  selectionLocked?: boolean
}

/**
 * A click on a row's title (or the space after it): nothing when `disabled`; with
 * `toggleSelectionOnRowClick`, the selection flips unless `selectionLocked`; otherwise the row's
 * click, else its row or title click, else it opens or closes.
 */
export function treeRowTitleClick(
  row: Pick<
    TreeRowProps,
    | 'disabled'
    | 'selectionLocked'
    | 'toggleSelectionOnRowClick'
    | 'selected'
    | 'onSelectChange'
    | 'onClick'
    | 'onRowClick'
    | 'onTitleClick'
    | 'onToggleOpen'
  >,
  event: React.MouseEvent<HTMLButtonElement>,
) {
  if (row.disabled) return
  if (row.toggleSelectionOnRowClick && !row.selectionLocked)
    row.onSelectChange?.(row.selected !== true, { shift: event.shiftKey })
  else if (row.onClick) row.onClick(event)
  else (row.onRowClick ?? row.onTitleClick ?? row.onToggleOpen)?.()
}

/** `TreeRowProps.rowProps`: data attributes and a class of the row's line. */
export type TreeRowLineProps = Pick<
  React.HTMLAttributes<HTMLDivElement>,
  'className' | 'draggable' | 'onDragStart' | 'onPointerDown'
> & {
  [key: `data-${string}`]: string | boolean | undefined
}

/**
 * The classes of a row's hover-only control (a ⋯ `RowMenu`, a `TreeRowButton`): hidden until the
 * `group/tree-row` around it is hovered, holds the keyboard focus or has its row menu open (the
 * control's own `data-state=open` too), and always shown on a device without hover (`hover: none`).
 */
export const ROW_REVEAL_CLASS =
  'opacity-0 group-hover/tree-row:opacity-100 group-has-[:focus-visible]/tree-row:opacity-100 group-has-[[data-row-menu][data-state=open]]/tree-row:opacity-100 data-[state=open]:opacity-100 [@media(hover:none)]:opacity-100'

/**
 * Inside a `TreeRow`'s own line: a hover-only ⋯ `RowMenu` there floats over the row's text
 * (`RowHoverActions`) instead of taking its own width. `RowHoverActions` and `RowEndSwap` turn it
 * off for what they hold.
 */
const TreeRowOverlay = createContext(false)

/** What it holds keeps its own place in the row (a `RowEndSwap`'s action, already over its text). */
export function TreeRowOverlayOff({ children }: { children: React.ReactNode }) {
  return <TreeRowOverlay.Provider value={false}>{children}</TreeRowOverlay.Provider>
}

/** Whether a hover-only control here should float over its tree row's text (`RowHoverActions`). */
export const useTreeRowOverlay = () => useContext(TreeRowOverlay)

/**
 * A tree row's hover-only controls (its ⋯, a folder's +) where they sit in the row, taking no
 * width there: revealed (`ROW_REVEAL_CLASS`), they float over the end of the text before them on
 * a fade of the row's fill (`--tree-row-fill`), so a row's title and counts keep the whole width
 * at rest and the buttons after them (eye, lock) stay lined up from row to row. After an end
 * chevron (a folder, a section header) their width stays free (`--tree-row-hover-w`), so they
 * float over that space and never cover the chevron.
 * On a device without hover they sit in the row, always shown.
 */
export function RowHoverActions({ children }: { children: React.ReactNode }) {
  return (
    <span
      data-row-hover-actions={Math.min(Children.toArray(children).length, 3)}
      className="relative flex w-0 shrink-0 items-center self-stretch [@media(hover:none)]:w-auto"
    >
      <span
        className={cn(
          'pointer-events-none absolute inset-y-0 right-0 flex items-center pl-4 [background:linear-gradient(to_right,transparent,var(--tree-row-fill)_1rem)] *:pointer-events-auto [@media(hover:none)]:static [@media(hover:none)]:pl-0 [@media(hover:none)]:[background:none]',
          ROW_REVEAL_CLASS,
        )}
      >
        <TreeRowOverlay.Provider value={false}>{children}</TreeRowOverlay.Provider>
      </span>
    </span>
  )
}

/** One indent step, in px (1.5rem, as in AuxxAI). */
export const TREE_ROW_INDENT_PX = 24
const INDENT_PX = TREE_ROW_INDENT_PX
/**
 * A selectable row's lead: its icon, giving way to its checkbox on the hover of the `group/tree-row`
 * around it, on keyboard focus inside it and while the list has checked rows (`selecting`).
 */
export function RowLead({
  icon,
  compact,
  selectable,
  selecting,
  selected,
  disabled,
  selectionLabel,
  onSelectChange,
}: {
  icon?: React.ReactNode
  compact?: boolean
  selectable?: boolean
  selecting?: boolean
  selected?: boolean | 'indeterminate'
  disabled?: boolean
  selectionLabel: string
  onSelectChange?: (selected: boolean, modifiers: RowCheckModifiers) => void
}) {
  const check = useRowCheckHandlers(onSelectChange)
  return (
    <div
      data-tree-row-lead
      data-selecting={selecting || undefined}
      className={cn(
        'relative flex size-7 shrink-0 items-center justify-center text-muted-foreground',
        compact && 'size-6',
      )}
    >
      <span
        className={cn(
          'flex items-center justify-center transition-opacity [&_svg]:size-4',
          selectable &&
            (selecting
              ? 'opacity-0'
              : 'group-hover/tree-row:opacity-0 group-has-[:focus-visible]/tree-row:opacity-0 [@media(hover:none)]:opacity-0'),
        )}
      >
        {icon}
      </span>
      {selectable && (
        <div
          className={cn(
            'absolute inset-0 flex items-center justify-center transition-opacity',
            !selecting &&
              'opacity-0 group-hover/tree-row:opacity-100 group-has-[:focus-visible]/tree-row:opacity-100 [@media(hover:none)]:opacity-100',
          )}
        >
          <RowCheckbox
            checked={selected ?? false}
            disabled={disabled}
            aria-label={selectionLabel}
            {...check}
          />
        </div>
      )}
    </div>
  )
}

export function TreeRow({
  title,
  titleContent,
  label,
  icon,
  secondary,
  secondaryPlacement = 'end',
  secondaryClassName,
  actions,
  trailing,
  endActions,
  depth = 0,
  compact = false,
  selected,
  active = selected === true,
  selectable,
  selecting,
  onSelectChange,
  selectionLabel,
  toggleSelectionOnRowClick,
  expandable,
  chevronPosition = 'end',
  isOpen,
  onToggleOpen,
  onClick,
  onRowClick,
  onPreviewChange,
  onTitleClick,
  onDoubleClick,
  children,
  className,
  rowClassName,
  connector = true,
  description,
  descriptionTooltip = false,
  ariaLabel,
  rowProps,
  rootProps,
  expandId,
  disabled = false,
  selectionLocked = false,
}: TreeRowProps) {
  const preview = useRef({ pointer: false, focus: false, active: false, callback: onPreviewChange })
  preview.current.callback = onPreviewChange
  const previewChanged = (kind: 'pointer' | 'focus', active: boolean) => {
    const state = preview.current
    state[kind] = active
    const shown = state.pointer || state.focus
    if (shown !== state.active) {
      state.active = shown
      state.callback?.(shown)
    }
  }
  useEffect(
    () => () => {
      if (preview.current.active) preview.current.callback?.(false)
    },
    [],
  )
  // The connector sits on this row's icon center: row px-1 (4px) + half the icon box.
  const nested = (
    <>
      {connector && (
        <div
          aria-hidden
          className="absolute top-0 bottom-0 z-0 w-px bg-border"
          style={{ left: `${depth * INDENT_PX + (compact ? 16 : 18)}px` }}
        />
      )}
      {children}
    </>
  )
  const chevron = expandable && (
    <button
      type="button"
      aria-label={`${isOpen ? 'Collapse' : 'Expand'} ${typeof (title ?? label) === 'string' ? (title ?? label) : ''}`}
      aria-expanded={isOpen}
      className="flex size-6 shrink-0 items-center justify-center rounded hover:bg-muted"
      onClick={(event) => {
        event.stopPropagation()
        onToggleOpen?.()
      }}
    >
      <CollapsibleChevron open={!!isOpen} className="size-3.5" />
    </button>
  )
  const hasChildren = children !== undefined && children !== null && children !== false
  // An expandable row's title and its `secondary` hug their text so the chevron follows them (as
  // in AuxxAI); the space after it clicks as the title does.
  const hugTitle = chevronPosition === 'end' && !!expandable
  const titleButton = useRef<HTMLButtonElement>(null)
  // In a phone's browser, holding a row checks it, and while rows are checked a tap checks more.
  const canCheck = !!selectable && !!onSelectChange && !disabled && !selectionLocked
  const hold = useRowHold(
    canCheck && !selecting ? () => onSelectChange?.(true, { shift: false }) : undefined,
  )
  const tapChecks = (element: Element) =>
    canCheck && !!selecting && !!onClick && !!element.closest('[data-phone-sheet]')
  const titleTooltip = descriptionTooltip && !!description
  const titleBox = (
    <button
      ref={titleButton}
      type="button"
      aria-pressed={active}
      aria-label={ariaLabel}
      aria-disabled={disabled || undefined}
      title={titleTooltip ? undefined : description}
      className={cn(
        'flex min-w-0 items-center gap-2 rounded px-1 py-2 text-left focus-visible:outline-1 focus-visible:-outline-offset-1 focus-visible:outline-ring',
        !hugTitle && 'flex-1',
        compact && 'py-1',
        disabled && 'cursor-default',
      )}
      onClick={(event) => {
        event.stopPropagation()
        treeRowTitleClick(
          {
            disabled,
            selectionLocked,
            toggleSelectionOnRowClick: toggleSelectionOnRowClick || tapChecks(event.currentTarget),
            selected,
            onSelectChange,
            onClick,
            onRowClick,
            onTitleClick,
            onToggleOpen,
          },
          event,
        )
      }}
      onDoubleClick={disabled ? undefined : onDoubleClick}
    >
      <span className={cn('min-w-0 truncate', secondaryPlacement === 'end' && 'flex-1')}>
        {title ?? label}
      </span>
      {secondary && (
        <span className={cn('shrink-0 text-xs text-muted-foreground', secondaryClassName)}>
          {secondary}
        </span>
      )}
    </button>
  )
  return (
    <div className={className} {...rootProps}>
      {/* The indent sits outside the row, so the hover and active background start at the indent. */}
      <div
        {...rowProps}
        {...(expandId === undefined ? {} : { [EXPAND_ROW_ATTRIBUTE]: expandId })}
        style={{ paddingLeft: `${depth * INDENT_PX}px` }}
      >
        <div
          className={cn(
            // `--tree-row-fill`: the row's fill while its controls show (hover), under `RowHoverActions`.
            'group/tree-row flex min-h-9 items-center gap-1 rounded-md px-1 text-sm [--tree-row-fill:var(--accent)]',
            // The width of its RowHoverActions' buttons, kept free after an end chevron.
            'has-[[data-row-hover-actions="1"]]:[--tree-row-hover-w:1.5rem] has-[[data-row-hover-actions="2"]]:[--tree-row-hover-w:3rem] has-[[data-row-hover-actions="3"]]:[--tree-row-hover-w:4.5rem]',
            disabled ? 'text-muted-foreground' : 'hover:bg-accent',
            compact && 'min-h-7',
            active && !disabled && 'bg-accent text-accent-foreground',
            rowClassName,
          )}
          data-disabled={disabled || undefined}
          {...hold}
          onPointerEnter={(event) => {
            if (event.pointerType !== 'touch') previewChanged('pointer', true)
          }}
          onPointerLeave={() => previewChanged('pointer', false)}
          onFocus={() => previewChanged('focus', true)}
          onBlur={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget)) previewChanged('focus', false)
          }}
          onClick={
            toggleSelectionOnRowClick && !disabled && !selectionLocked
              ? (event) => onSelectChange?.(selected !== true, { shift: event.shiftKey })
              : undefined
          }
        >
          <TreeRowOverlay.Provider value={true}>
            {chevronPosition === 'start' && chevron}
            {(icon || selectable) && (
              <RowLead
                icon={icon}
                compact={compact}
                selectable={selectable}
                selecting={selecting}
                selected={selected}
                disabled={disabled || selectionLocked}
                selectionLabel={
                  selectionLabel ??
                  `Select ${typeof (title ?? label) === 'string' ? (title ?? label) : 'item'}`
                }
                onSelectChange={onSelectChange}
              />
            )}
            {titleContent ? (
              <div className="min-w-0 flex-1 px-1">{titleContent}</div>
            ) : titleTooltip ? (
              // Under the row's start: the row's own buttons stay clear.
              <LazyTooltip content={description} side="bottom" align="start" allowInteraction>
                {titleBox}
              </LazyTooltip>
            ) : (
              titleBox
            )}
            {chevronPosition === 'end' && chevron}
            {hugTitle && !titleContent && (
              <div
                aria-hidden
                className="min-w-[var(--tree-row-hover-w,0px)] flex-1 self-stretch [@media(hover:none)]:min-w-0"
                onClick={(event) => {
                  event.stopPropagation()
                  // Preserve Ctrl/Meta/Shift modifiers from the pointer event: calling
                  // `titleButton.current?.click()` would synthesize a modifier-free click.
                  titleButton.current?.focus()
                  treeRowTitleClick(
                    {
                      disabled,
                      selectionLocked,
                      toggleSelectionOnRowClick:
                        toggleSelectionOnRowClick || tapChecks(event.currentTarget),
                      selected,
                      onSelectChange,
                      onClick,
                      onRowClick,
                      onTitleClick,
                      onToggleOpen,
                    },
                    event as unknown as React.MouseEvent<HTMLButtonElement>,
                  )
                }}
                onDoubleClick={disabled ? undefined : onDoubleClick}
              />
            )}
            {endActions && (
              // Row high: a `RowHoverActions` fades the row's text from top to bottom, not behind a line.
              <div
                className="flex shrink-0 items-center self-stretch"
                onClick={(event) => event.stopPropagation()}
              >
                {endActions}
              </div>
            )}
            {(trailing ?? actions) && (
              // Row high, as `endActions`: a `RowHoverActions` here (the ⋯) fills the row's height,
              // so its fade covers the text under the button (a view's sheet number).
              <div
                className="flex shrink-0 items-center gap-1 self-stretch"
                onClick={(event) => event.stopPropagation()}
              >
                {trailing ?? actions}
              </div>
            )}
          </TreeRowOverlay.Provider>
        </div>
      </div>
      {expandable ? (
        <AnimatedCollapsibleContent open={!!isOpen} className="relative flex flex-col">
          {nested}
        </AnimatedCollapsibleContent>
      ) : (
        hasChildren && <div className="relative flex flex-col">{nested}</div>
      )}
    </div>
  )
}

export interface TreeRowGripProps {
  /** The row's resting leading icon. Omit for a row that has no icon. */
  icon?: React.ReactNode
  /** Props spread onto the handle itself, for a list that drives its own drag and keys (the PDF sidebar's edit mode). */
  handleProps?: React.HTMLAttributes<HTMLElement>
  /**
   * The handle of a `useListDrag` list in handle mode (`ReorderList`): the grip is a focusable
   * button named `label` and marked `data-list-drag-handle`, so a press on it starts the drag and
   * the list's keyboard moves take its keys (plain ↑/↓ and Alt+↑/↓ move the row).
   */
  label?: string
  /** True while this row is the one being dragged, which pins the grip visible. */
  isDragging?: boolean
  /** The grip shows without a hover, in the icon's place (an edit mode's list of rows). */
  shown?: boolean
}

/**
 * The drag handle of a sortable `TreeRow` (as in AuxxAI): pass it as the row's `icon`. It is
 * revealed on row hover or keyboard focus in the leading slot, cross-fading icon → grip; a row
 * without an icon fades the grip into the empty slot. A device without hover (`hover: none`) always
 * shows the grip, as it does the row's checkbox and its action buttons.
 */
export function TreeRowGrip({ icon, handleProps, label, isDragging, shown }: TreeRowGripProps) {
  const listHandle = label !== undefined && {
    role: 'button',
    tabIndex: 0,
    'aria-label': label,
    'aria-keyshortcuts': 'ArrowUp ArrowDown Alt+ArrowUp Alt+ArrowDown',
    'data-list-drag-handle': '',
  }
  return (
    <span className="group/tree-row-grip relative flex size-6 items-center justify-center">
      {icon !== undefined && (
        <span
          className={cn(
            'flex items-center justify-center transition-opacity',
            isDragging
              ? 'opacity-0'
              : 'group-hover/tree-row:opacity-0 group-has-[:focus-visible]/tree-row-grip:opacity-0 [@media(hover:none)]:opacity-0',
          )}
        >
          {icon}
        </span>
      )}
      <span
        {...listHandle}
        {...handleProps}
        onClick={(event) => event.stopPropagation()}
        className={cn(
          'flex cursor-grab touch-none items-center justify-center rounded transition-opacity focus-visible:outline-1 focus-visible:-outline-offset-1 focus-visible:outline-ring active:cursor-grabbing',
          icon !== undefined && 'absolute inset-0',
          isDragging || shown
            ? 'opacity-100'
            : 'opacity-0 focus-visible:opacity-100 group-hover/tree-row:opacity-100 [@media(hover:none)]:opacity-100',
        )}
      >
        <GripVertical className="size-4" />
      </span>
    </span>
  )
}

/**
 * Compact icon button for a `TreeRow`'s `actions` slot (as in AuxxAI): revealed on row hover or
 * keyboard focus, sizes child svgs to 3.5. `persistent` keeps it visible; `tooltipText` wraps it in
 * a left-side tooltip.
 */
const treeRowButtonVariants = cva(
  'inline-flex shrink-0 items-center justify-center rounded-md p-1 transition-opacity focus-visible:opacity-100 focus-visible:outline-1 focus-visible:-outline-offset-1 focus-visible:outline-ring disabled:pointer-events-none group-hover/tree-row:disabled:opacity-40 [@media(hover:none)]:disabled:opacity-40 [&_svg]:size-3.5',
  {
    variants: {
      variant: {
        default: `text-muted-foreground hover:bg-primary/5 hover:text-foreground ${ROW_REVEAL_CLASS}`,
        destructive: `text-muted-foreground hover:bg-destructive/10 hover:text-destructive ${ROW_REVEAL_CLASS}`,
      },
      persistent: {
        false: '',
        true: 'opacity-100',
      },
    },
    defaultVariants: { variant: 'default', persistent: false },
  },
)

export interface TreeRowButtonProps
  extends React.ComponentPropsWithoutRef<'button'>,
    VariantProps<typeof treeRowButtonVariants> {
  /** Tooltip text shown on the left. When omitted, no tooltip is rendered. */
  tooltipText?: string
}

export function TreeRowButton({
  variant,
  persistent,
  className,
  tooltipText,
  type = 'button',
  onClick,
  ...props
}: TreeRowButtonProps) {
  const button = (
    <button
      type={type}
      className={cn(treeRowButtonVariants({ variant, persistent }), className)}
      // An action button never triggers the row's click.
      onClick={(event) => {
        event.stopPropagation()
        onClick?.(event)
      }}
      {...props}
    />
  )
  if (!tooltipText) return button
  return (
    <LazyTooltip side="left" content={tooltipText} allowInteraction delayDuration={500}>
      {button}
    </LazyTooltip>
  )
}
