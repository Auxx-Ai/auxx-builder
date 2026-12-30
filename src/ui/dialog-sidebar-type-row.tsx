/**
 * The pane's type rows in the type dialogs: an `h-7` row per type drawn like the sidebar's rows
 * (`DialogSidebar`), with its sample (a swatch, a line, a pattern), its name and, at its end,
 * "default", a use count or "unused" that gives way to its ⋯ on hover (`RowEndSwap`, RO7); the same
 * entries at a right-click (`RowContextMenu`, RO8). A click or Enter opens the type (the dialog
 * drills in, `DialogSidebarSubpages`). `DialogSidebarTypeList` holds the rows of one category,
 * under a heading where the pane lists several (TD10's search results). `selectable` rows check as
 * a selectable `TreeRow`'s (`RowLead`): the icon gives way to a checkbox on hover and keyboard
 * focus, and on every row while the list has checked rows (`selecting`); Shift reports a range
 * (Manage Links › Images). A `picture` row (the List view's previews) draws the preview at its own
 * size in a box before the name, its checkbox in the box's corner as an `ItemTile`'s
 * (`TileCheckbox`), the preview kept. `DialogSidebarFamilyRow` is the row's family look: a chevron
 * after its name that opens the family's types in place as indented child rows. Design-free: the
 * Estimator chunk may use it through `dialog-sidebar.tsx`.
 */
import { Lock, MousePointerClick } from 'lucide-react'
import type { DragEvent, ReactNode } from 'react'
import { Button } from './components/button'
import { CollapsibleChevron } from './components/collapsible'
import { TileCheckbox } from './components/item-tile'
import { RowEndSwap } from './components/row-end-swap'
import { RowLead, type RowCheckModifiers } from './components/tree-row'
import type { DialogSidebarItemMenu } from './dialog-sidebar'
import { cn } from './lib/utils'
import { RowContextMenu, RowMenu, RowMenuEntries, RowMenuSeparator } from './row-menu'

export interface DialogSidebarTypeRowProps {
  /** The type's name: the row's text and its open button's accessible name. */
  label: string
  /** Before the name: the type's sample (swatch, line, pattern) or icon. */
  icon?: ReactNode
  /**
   * In place of `icon`: a preview drawn at its own size (`TYPE_ROW_PICTURE`). The row grows to it
   * and a selectable row's checkbox sits in its corner; a click on it opens the row.
   */
  picture?: ReactNode
  /** At the row's end, muted: "default", "4 uses", "unused"; swapped for the ⋯ on hover. */
  end?: ReactNode
  /**
   * The ⋯ and right-click menu (Duplicate, Rename, Set as default, Update from library, Delete, as
   * the type allows): `entries`, then `items`, with trailing destructive entries kept last.
   */
  menu?: DialogSidebarItemMenu
  /** A click or Enter on the row: drill into the type's page. */
  onOpen?: () => void
  /** Greyed and not opened (the menu stays). */
  disabled?: boolean
  /** A lock after the name: the type cannot be edited (lift types, TD11). */
  readOnly?: boolean
  /** The field's current value in a picker (Choose material): the accent and `aria-current`. */
  current?: boolean
  /** In place of the name: its rename field (`useRowRename`'s `row(…).titleContent`). */
  titleContent?: ReactNode
  /** In place of the end and the ⋯ while renaming: the rename's Accept and Cancel. */
  actions?: ReactNode
  /** `data-*` attributes of the row (`data-type-id`). */
  data?: Readonly<Record<`data-${string}`, string>>
  className?: string
  /**
   * Place: a button before the ⋯ that starts placing the type, and the row dragged into a view
   * (`onDragStart` sets the drag's data). Absent: neither.
   */
  place?: { label: string; onPlace: () => void; onDragStart?: (event: DragEvent) => void }
  /** The row checks (its icon gives way to a checkbox on hover and focus). */
  selectable?: boolean
  /** Some row of the list is checked: every selectable row shows its checkbox. */
  selecting?: boolean
  /** Checked: the checkbox and the accent; `indeterminate` for a family with some types checked. */
  selected?: boolean | 'indeterminate'
  /** The checkbox changed; `shift` for a range (`useCheckRange`). */
  onSelectChange?: (selected: boolean, modifiers: RowCheckModifiers) => void
  /** The checkbox's accessible name; "Select <label>" by default. */
  selectionLabel?: string
  /**
   * Right after the name (a family's chevron, as an expandable `TreeRow`'s): the name hugs its
   * text and the space after it still opens the row.
   */
  afterTitle?: ReactNode
}

/** A menu's entries with the trailing destructive ones (Delete) after `items`. */
function TypeRowMenu({ menu }: { menu: DialogSidebarItemMenu }) {
  const entries = menu.entries ?? []
  let at = entries.length
  while (at > 0 && entries[at - 1].destructive) at--
  const lead = entries.slice(0, at)
  const trail = entries.slice(at)
  return (
    <>
      {lead.length > 0 && <RowMenuEntries entries={lead} />}
      {menu.items}
      {trail.length > 0 && (
        <>
          {(lead.length > 0 || !!menu.items) && <RowMenuSeparator />}
          <RowMenuEntries entries={trail} />
        </>
      )}
    </>
  )
}

export function DialogSidebarTypeRow({
  label,
  icon,
  picture,
  end,
  menu,
  onOpen,
  disabled,
  readOnly,
  current,
  titleContent,
  actions,
  data,
  className,
  place,
  selectable,
  selecting,
  selected,
  onSelectChange,
  selectionLabel,
  afterTitle,
}: DialogSidebarTypeRowProps) {
  const renaming = titleContent !== undefined && titleContent !== null
  const hasPicture = picture !== undefined && picture !== null
  const pictureBox = hasPicture && (
    <span
      data-row-picture=""
      className="relative ml-2 flex shrink-0 items-center justify-center"
      onClick={disabled || renaming ? undefined : onOpen}
    >
      {picture}
      {selectable && !renaming && (
        <TileCheckbox
          selected={selected ?? false}
          selecting={selecting}
          onSelectChange={onSelectChange}
          label={selectionLabel ?? `Select ${label}`}
          className="right-0.5 bottom-0.5"
        />
      )}
    </span>
  )
  const lead = selectable && !renaming && !hasPicture && (
    <RowLead
      icon={icon}
      selectable
      selecting={selecting}
      selected={selected ?? false}
      selectionLabel={selectionLabel ?? `Select ${label}`}
      onSelectChange={onSelectChange}
    />
  )
  const items = menu && <TypeRowMenu menu={menu} />
  const placeButton = place && !renaming && (
    <Button
      size="icon-xs"
      variant="ghost"
      aria-label={place.label}
      title={place.label}
      data-row-place=""
      onClick={place.onPlace}
    >
      <MousePointerClick />
    </Button>
  )
  const row = (
    <div
      data-sidebar-type-row=""
      {...data}
      {...(place?.onDragStart && !renaming
        ? { draggable: true, onDragStart: place.onDragStart }
        : {})}
      className={cn(
        'group/tree-row flex min-w-0 items-center rounded-md pr-1 text-sm hover:bg-accent',
        hasPicture ? 'min-h-7 py-0.5' : 'h-7',
        disabled && 'opacity-50',
        current && 'bg-accent font-medium',
        selectable && selected === true && 'bg-accent',
        className,
      )}
      {...(selectable && {
        'data-row-selected':
          selected === true ? 'true' : selected === 'indeterminate' ? 'mixed' : 'false',
      })}
    >
      {lead}
      {pictureBox}
      {renaming ? (
        <div className="flex min-w-0 flex-1 items-center gap-2 px-2 [&_svg]:size-4 [&_svg]:shrink-0 [&_svg]:text-muted-foreground">
          {!hasPicture && icon}
          <div className="min-w-0 flex-1">{titleContent}</div>
        </div>
      ) : (
        <button
          type="button"
          title={label}
          disabled={disabled}
          aria-current={current || undefined}
          className={cn(
            'flex h-7 min-w-0 items-center gap-2 rounded-md px-2 pr-1 text-left',
            !afterTitle && 'flex-1',
            lead && 'pl-1',
            'focus-visible:outline-1 focus-visible:-outline-offset-1 focus-visible:outline-ring disabled:pointer-events-none',
            '[&_svg]:size-4 [&_svg]:shrink-0 [&_svg]:text-muted-foreground',
          )}
          onClick={onOpen}
        >
          {!lead && !hasPicture && icon}
          <span className={cn('min-w-0 truncate', !afterTitle && 'flex-1')}>{label}</span>
          {readOnly && (
            <>
              <Lock aria-hidden className="size-3.5!" />
              <span className="sr-only">(read only)</span>
            </>
          )}
        </button>
      )}
      {afterTitle}
      {afterTitle && !renaming && (
        // The rest of the row opens it as the name does (the name's button holds the keyboard).
        <div aria-hidden className="h-7 min-w-0 flex-1" onClick={disabled ? undefined : onOpen} />
      )}
      {renaming ? (
        actions && <div className="flex shrink-0 items-center">{actions}</div>
      ) : menu ? (
        <RowEndSwap
          text={end === undefined ? undefined : <span className="tabular-nums">{end}</span>}
          action={
            <>
              {placeButton}
              <RowMenu label={menu.label}>{items}</RowMenu>
            </>
          }
        />
      ) : (
        end !== undefined && (
          <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{end}</span>
        )
      )}
    </div>
  )
  // A rename field keeps the browser's own menu.
  return menu && !renaming ? <RowContextMenu items={items}>{row}</RowContextMenu> : row
}

export interface DialogSidebarFamilyRowProps extends DialogSidebarTypeRowProps {
  /** The family's types are shown under its row. */
  open: boolean
  onOpenChange: (open: boolean) => void
  /** `data-*` attributes of the family (its row and its child rows together). */
  familyData?: Readonly<Record<`data-${string}`, string>>
  /** The family's type rows, shown indented while `open`. */
  children?: ReactNode
}

/**
 * A family's row (CFT14): a type row with a chevron after its name; the chevron opens the family's
 * types in place as indented child rows, a click on the row itself is `onOpen` (the family's page).
 */
export function DialogSidebarFamilyRow({
  open,
  onOpenChange,
  familyData,
  children,
  className,
  ...row
}: DialogSidebarFamilyRowProps) {
  return (
    <div className="flex flex-col gap-px" data-sidebar-family-row="" {...familyData}>
      <DialogSidebarTypeRow
        {...row}
        className={cn('font-medium', className)}
        afterTitle={
          <button
            type="button"
            aria-label={`${open ? 'Collapse' : 'Expand'} ${row.label}`}
            aria-expanded={open}
            data-family-toggle=""
            className="flex size-6 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-muted focus-visible:outline-1 focus-visible:-outline-offset-1 focus-visible:outline-ring"
            onClick={() => onOpenChange(!open)}
          >
            <CollapsibleChevron open={open} className="size-3.5" />
          </button>
        }
      />
      {open && (
        // The connector sits under the family's icon center (px-2 + half the icon), as a `TreeRow`'s.
        <DialogSidebarTypeList aria-label={row.label} className="ml-4 border-l border-border pl-1">
          {children}
        </DialogSidebarTypeList>
      )}
    </div>
  )
}

export interface DialogSidebarTypeListProps {
  /** A heading over the rows (the category's name where the pane lists several, TD10). */
  heading?: string
  /** The group's accessible name without a heading. */
  'aria-label'?: string
  /** `data-*` attributes of the group (`data-type-category`). */
  data?: Readonly<Record<`data-${string}`, string>>
  className?: string
  /** `DialogSidebarTypeRow`s. */
  children: ReactNode
}

/** The type rows of one category, under its heading when given (TD7, TD10). */
export function DialogSidebarTypeList({
  heading,
  'aria-label': ariaLabel,
  data,
  className,
  children,
}: DialogSidebarTypeListProps) {
  return (
    <div
      role="group"
      aria-label={heading ?? ariaLabel}
      {...data}
      className={cn('flex flex-col gap-px', className)}
    >
      {heading && (
        <div aria-hidden className="px-2 pt-1 pb-1 text-xs font-medium text-muted-foreground">
          {heading}
        </div>
      )}
      {children}
    </div>
  )
}
