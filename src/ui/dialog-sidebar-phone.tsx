import { Plus } from 'lucide-react'
import { Button } from './components/button'
import {
  type DialogSidebarGroup,
  type DialogSidebarItem,
  type DialogSidebarProps,
  DialogSidebarSelect,
} from './dialog-sidebar'
import { usePhone } from './lib/device-layout'
import { RowMenu, type RowMenuEntry } from './row-menu'

/**
 * A sidebar dialog's list on a phone (`DialogSidebarPane`'s `narrowSidebar`), where the sidebar is
 * not drawn: the select of its items, a + with what the sidebar adds and a ⋯ with the checked
 * item's menu, which would have no other place there. A narrow desktop window keeps the select.
 */
export function DialogSidebarNarrow<T extends string>({
  'aria-label': ariaLabel,
  items,
  menuItems = items,
  value,
  onValueChange,
  addAction,
  groups,
  placeholder,
}: {
  'aria-label': string
  /** The select's items; none draws only the +. */
  items: readonly DialogSidebarItem<T>[]
  /** The items whose menus show, when the select's differ. */
  menuItems?: readonly DialogSidebarItem<T>[]
  value: T
  onValueChange: (value: T) => void
  addAction?: DialogSidebarProps<T>['addAction']
  /** The select's headings and its text while nothing is chosen (`DialogSidebarSelect`). */
  groups?: readonly { id: string; label: string }[]
  placeholder?: string
}) {
  const phone = usePhone()
  const select = items.length > 0 && (
    <DialogSidebarSelect
      aria-label={ariaLabel}
      items={items}
      groups={groups}
      value={value}
      placeholder={placeholder}
      onValueChange={onValueChange}
    />
  )
  if (!phone) return select || null
  const actions = sidebarAdds(addAction)
  const only = actions.length === 1 ? actions[0] : undefined
  const adds = actions.flatMap((action): RowMenuEntry[] =>
    'menu' in action
      ? action.menu.map((entry) => ({ ...entry, icon: entry.icon ?? <Plus /> }))
      : [
          {
            label: action.label,
            icon: action.icon ?? <Plus />,
            ...(action.disabled ? { reason: 'Nothing to do this with yet' } : {}),
            onSelect: action.onClick,
          },
        ],
  )
  const menu = menuItems.find((item) => item.value === value)?.menu
  return (
    <div className="flex h-full items-center">
      {select}
      {only && 'onClick' in only ? (
        <Button
          variant="ghost"
          size="icon-xs"
          aria-label={only.label}
          disabled={only.disabled}
          onClick={only.onClick}
        >
          <Plus />
        </Button>
      ) : (
        adds.length > 0 && (
          <RowMenu
            visible
            label={only?.label ?? 'Add'}
            disabled={only?.disabled}
            icon={<Plus />}
            entries={adds}
          />
        )
      )}
      {menu && (
        <RowMenu visible label={menu.label} entries={menu.entries}>
          {menu.items}
        </RowMenu>
      )}
    </div>
  )
}

type AddAction = DialogSidebarProps<string>['addAction']

const sidebarAdds = (addAction: AddAction) =>
  addAction === undefined ? [] : 'label' in addAction ? [addAction] : addAction

/** The select's headings: only when every item stands under a named group, which it needs. */
export function dialogSidebarPhoneGroups(
  items: readonly { group?: string }[],
  groups: readonly DialogSidebarGroup[] = [],
): { id: string; label: string }[] | undefined {
  const named = groups.flatMap(({ id, label }) =>
    label && items.some((item) => item.group === id) ? [{ id, label }] : [],
  )
  const all = items.every((item) => named.some((group) => group.id === item.group))
  return named.length > 1 && all ? named : undefined
}

/**
 * What a `DialogSidebar` puts in its pane's bar on a phone (`DialogSidebarPane`), so no dialog has
 * to: its add actions and the chosen item's menu beside the dialog's own `narrowSidebar`, or with `picker` the whole
 * `DialogSidebarNarrow`. While the list is empty the adds say their names.
 */
export function DialogSidebarPhoneBar<T extends string>({
  picker,
  groups,
  ...list
}: Pick<DialogSidebarProps<T>, 'aria-label' | 'items' | 'value' | 'onValueChange' | 'addAction'> & {
  groups?: readonly DialogSidebarGroup[]
  picker: boolean
}) {
  const { items, addAction } = list
  const adds = sidebarAdds(addAction)
  if (items.length === 0 && adds.every((add) => 'onClick' in add))
    return adds.map((add) => (
      <Button
        key={add.label}
        variant="ghost"
        size="xs"
        disabled={add.disabled}
        onClick={add.onClick}
      >
        {add.icon ?? <Plus />}
        {add.label}
      </Button>
    ))
  if (!picker && !addAction && !items.some((item) => item.menu)) return null
  return (
    <DialogSidebarNarrow
      {...list}
      items={picker ? items : []}
      menuItems={items}
      groups={dialogSidebarPhoneGroups(items, groups)}
      placeholder={list['aria-label']}
    />
  )
}
