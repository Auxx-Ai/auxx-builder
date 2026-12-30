/**
 * The View and Size groups of a section menu over an `ItemView` (item views plan, "Section menu"):
 * Compact list, List or Icons, and Tiny, Small, Medium or Large (disabled in Compact list). Used by
 * the PDF Pages section and the Tool Chest; with `submenus` each group is a submenu (View ›, Size ›)
 * showing its current choice, as the Pages and Sheets section menu has them.
 */
import type { ReactNode } from 'react'
import {
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
} from './dropdown-menu'
import {
  ITEM_VIEW_SIZES,
  type ItemViewChoice,
  isItemViewMode,
  isItemViewSize,
} from './item-view-model'

export const MODE_LABELS = { compact: 'Compact list', list: 'List', icons: 'Icons' } as const
export const SIZE_LABELS = {
  tiny: 'Tiny',
  small: 'Small',
  medium: 'Medium',
  large: 'Large',
} as const

export function ItemViewMenuGroups({
  view,
  onChange,
  submenus = false,
}: {
  view: ItemViewChoice
  onChange: (view: ItemViewChoice) => void
  /** Each group a submenu (View ›, Size ›) instead of a labelled group. */
  submenus?: boolean
}) {
  const sized = view.mode !== 'compact'
  const modes = (
    <DropdownMenuRadioGroup
      value={view.mode}
      onValueChange={(value) => {
        if (isItemViewMode(value)) onChange({ ...view, mode: value })
      }}
    >
      {(['compact', 'list', 'icons'] as const).map((mode) => (
        <DropdownMenuRadioItem key={mode} value={mode}>
          {MODE_LABELS[mode]}
        </DropdownMenuRadioItem>
      ))}
    </DropdownMenuRadioGroup>
  )
  const sizes = (
    <DropdownMenuRadioGroup
      value={view.size}
      onValueChange={(value) => {
        if (isItemViewSize(value)) onChange({ ...view, size: value })
      }}
    >
      {ITEM_VIEW_SIZES.map((size) => (
        <DropdownMenuRadioItem key={size} value={size} disabled={!sized}>
          {SIZE_LABELS[size]}
        </DropdownMenuRadioItem>
      ))}
    </DropdownMenuRadioGroup>
  )
  if (submenus)
    return (
      <>
        <MenuGroupSub label="View" current={MODE_LABELS[view.mode]}>
          {modes}
        </MenuGroupSub>
        <MenuGroupSub label="Size" current={sized ? SIZE_LABELS[view.size] : null}>
          {sizes}
        </MenuGroupSub>
      </>
    )
  return (
    <>
      <DropdownMenuLabel className="text-xs font-medium text-muted-foreground">
        View
      </DropdownMenuLabel>
      {modes}
      <DropdownMenuLabel className="text-xs font-medium text-muted-foreground">
        Size
      </DropdownMenuLabel>
      {sizes}
    </>
  )
}

/** A group as a submenu: its name, then its current choice muted. */
function MenuGroupSub({
  label,
  current,
  children,
}: {
  label: string
  current: string | null
  children: ReactNode
}) {
  return (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger>
        <span className="flex-1">{label}</span>
        {current && <span className="pl-3 text-muted-foreground">{current}</span>}
      </DropdownMenuSubTrigger>
      <DropdownMenuSubContent>{children}</DropdownMenuSubContent>
    </DropdownMenuSub>
  )
}
