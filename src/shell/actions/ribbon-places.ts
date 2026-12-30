/**
 * Ribbon places: where each action sits on an app's ribbon, gathered from the action registry. A
 * button is declared by `toolbar.tab` and `toolbar.group` (`toolbar.size` small or large,
 * `toolbar.menu` for split buttons); a row of a group's list only by `ribbon`; an entry of File or
 * the settings tile by `home`. The ribbon, the group lists, Search with Reveal (M9) and the orphan
 * test all read `ribbonModel` and `unplacedMenuActions`.
 *
 * Pure and React-free. The app's tables (`RibbonAppSpec`) are in `src/shell/ui/ribbon/contracts.ts`;
 * the input types are here so the model does not import from the user interface.
 */
import {
  type ActionSurface,
  type ResolvedAction,
  type RibbonButtonSize,
  type RibbonHome,
  type RibbonPlace,
  type ToolbarItem,
  type ToolbarMenuButton,
  toolbarEntries,
} from './registry'

/** A group of a tab (R5): its id (`toolbar.group`, `ribbon.group`) and the name under its buttons. */
export interface RibbonGroupSpec {
  /** Higher values keep a group open longer on a crowded row. Default 0, ties fold from the right. */
  priority?: number
  id: string
  /** The group name under its buttons; clicking it opens the group's full list (R6). */
  label: string
  /**
   * The app lends content of its own for the group (`LentRibbon.groupContent`: fields, check
   * rows), so the group is kept with no button or list row.
   */
  content?: boolean
  /**
   * The colour icon id of the group's folded button (CI9), in place of its first button's or
   * row's (Modify › Constraints folds to its own icon, not its first row's Attach).
   */
  icon?: string
}

/** A tab as the ribbon draws it now: an app tab that is visible, or an active contextual tab. */
export interface ShownRibbonTab {
  id: string
  label: string
  groups: readonly RibbonGroupSpec[]
  /** A contextual tab (R10: the action bar's amber at its top edge, opened when it appears). */
  contextual: boolean
  /** The app tab open while none was chosen yet; absent on every tab: the first one. */
  opensFirst?: boolean
  /**
   * An edit session's tab (Edit sketch, Family editor): a command run from another tab while it
   * shows brings it back, as Revit's, so Finish stays at hand.
   */
  session?: boolean
}

/**
 * The resolved actions the ribbon reads: the app's toolbar items (`resolveToolbar`; those with a
 * `tab` are ribbon buttons) and its menu list (`resolveActions`, in menu order: list-only rows,
 * File and Help by `home`, and the list rows of buttons that are also menu entries).
 */
export interface RibbonActions<I = unknown> {
  toolbar: readonly ToolbarItem<I>[]
  menu: readonly ResolvedAction[]
}

/**
 * One place in a group's button row: a button, the split button of the items sharing a
 * `toolbar.menu` (R7), or the menu button of those sharing a `toolbar.menuButton` (R7a, `button`
 * set), gathered as `toolbarEntries` does, with its size (R5; it takes its first item's).
 */
export type RibbonButtonEntry<I = unknown> =
  | { kind: 'item'; item: ToolbarItem<I>; size: RibbonButtonSize }
  | {
      kind: 'menu'
      menu: string
      items: ToolbarItem<I>[]
      size: RibbonButtonSize
      /** A menu button's fixed label and icon (R7a); absent: a split button. */
      button?: ToolbarMenuButton
    }

/** One row of a group's full list (R6): every action of the group, buttons included. */
export interface RibbonListRow<I = unknown> {
  id: string
  label: string
  /** The menu shortcut, else the button's (`menuShortcut`, `shortcut`). */
  shortcut?: string
  disabled: boolean
  /** Why it is disabled; only on a disabled row. */
  disabledReason?: string
  liveDisabled?: ResolvedAction['liveDisabled']
  /** A toggle's state (the menu entry's `checked`, else the button's `pressed`). */
  checked?: boolean
  /** Synthesized for a toolbar-only button. Its check can also represent an active tool. */
  checkedFromButton?: true
  /** `checked` is the running tool's (`ActionDefinition.startsTool`), no switch's. */
  startsTool?: true
  /** The button's icon, else the action's own colour icon id (a list-only row's, CI6). */
  icon?: I
  /** The action is also a button of the group (false: list-only, R6). */
  button: boolean
  run: () => void
}

/** A section of a group's list: the unnamed first one, then one per `ribbon.section` heading. */
export interface RibbonListSection<I = unknown> {
  /** The heading (`RibbonPlace.section`); absent for the first section. */
  title?: string
  /** A submenu named `title` instead of a heading (`RibbonPlace.submenu`). */
  submenu?: boolean
  rows: RibbonListRow<I>[]
}

export interface RibbonGroupModel<I = unknown> {
  /** Higher values keep a group open longer on a crowded row. Default 0, ties fold from the right. */
  priority?: number
  id: string
  label: string
  /** The folded button's icon id (`RibbonGroupSpec.icon`); absent: its first button's or row's. */
  icon?: string
  /** The button row, in `toolbar.order` then definition order. */
  buttons: RibbonButtonEntry<I>[]
  /**
   * The full list (R6): the buttons' rows in button order, then the list-only rows in menu order,
   * by section.
   */
  list: RibbonListSection<I>[]
}

export interface RibbonTabModel<I = unknown> {
  id: string
  label: string
  contextual: boolean
  /** The tab's groups in the table's order; a group with no button and no row is left out. */
  groups: RibbonGroupModel<I>[]
}

const listRowOfMenu = <I>(action: ResolvedAction, button: ToolbarItem<I> | undefined) =>
  ({
    id: action.id,
    label: action.label,
    ...(action.shortcut ? { shortcut: action.shortcut } : {}),
    disabled: !!action.disabled,
    ...(action.disabledReason ? { disabledReason: action.disabledReason } : {}),
    ...(action.liveDisabled ? { liveDisabled: action.liveDisabled } : {}),
    ...(action.checked !== undefined ? { checked: action.checked } : {}),
    ...(action.startsTool ? { startsTool: true as const } : {}),
    ...(button?.icon !== undefined
      ? { icon: button.icon }
      : action.icon !== undefined
        ? { icon: action.icon as I }
        : {}),
    button: !!button,
    run: action.run,
  }) satisfies RibbonListRow<I>

const listRowOfButton = <I>(item: ToolbarItem<I>): RibbonListRow<I> => {
  const shortcut = item.shortcut
  return {
    id: item.id,
    label: item.label,
    ...(shortcut ? { shortcut } : {}),
    disabled: item.disabled,
    ...(item.disabledReason ? { disabledReason: item.disabledReason } : {}),
    ...(item.pressed !== undefined ? { checked: item.pressed, checkedFromButton: true } : {}),
    ...(item.icon !== undefined ? { icon: item.icon } : {}),
    button: true,
    run: item.run,
  }
}

const sizeOf = (item: ToolbarItem<unknown>): RibbonButtonSize => item.size ?? 'large'

/**
 * The ribbon of `spec`'s tabs (the shown tabs, `LentRibbon.tabs`): tabs → groups → buttons and the
 * group's full list. Buttons are the toolbar items whose `tab` and `group` name the place; list
 * rows are the menu actions whose `ribbon` does. A place no shown tab has is left out (a
 * contextual tab that is not active).
 */
export function ribbonModel<I>(
  actions: RibbonActions<I>,
  spec: { readonly tabs: readonly ShownRibbonTab[] },
): RibbonTabModel<I>[] {
  const menuById = new Map(actions.menu.map((action) => [action.id, action]))
  return spec.tabs.map((tab) => {
    const onTab = actions.toolbar.filter((item) => item.tab === tab.id)
    const groups = tab.groups.flatMap((group): RibbonGroupModel<I>[] => {
      const buttons = toolbarEntries(onTab, group.id).map(
        (entry): RibbonButtonEntry<I> =>
          entry.kind === 'item'
            ? { kind: 'item', item: entry.item, size: sizeOf(entry.item) }
            : {
                kind: 'menu',
                menu: entry.menu,
                items: entry.items,
                size: sizeOf(entry.items[0]),
                ...(entry.button ? { button: entry.button } : {}),
              },
      )
      const buttonItems = buttons.flatMap((entry) =>
        entry.kind === 'item' ? [entry.item] : entry.items,
      )
      const sections: RibbonListSection<I>[] = [
        {
          rows: buttonItems
            .filter((item) => !menuById.get(item.id)?.ribbon?.submenu)
            .map((item) => {
              const action = menuById.get(item.id)
              return action ? listRowOfMenu(action, item) : listRowOfButton(item)
            }),
        },
      ]
      for (const action of actions.menu) {
        const place = action.ribbon
        if (!place || place.tab !== tab.id || place.group !== group.id) continue
        // A lent button with the action's id already lists it (the family editor's Extrusion).
        const button = buttonItems.find((item) => item.id === action.id)
        if (button && !place.submenu) continue
        let section = sections.find((s) => s.title === place.section)
        if (!section) {
          section = {
            ...(place.section !== undefined ? { title: place.section } : {}),
            ...(place.submenu ? { submenu: true } : {}),
            rows: [],
          }
          sections.push(section)
        }
        section.rows.push(listRowOfMenu(action, button))
      }
      const list = sections.filter((section) => section.rows.length > 0)
      if (!buttons.length && !list.length && !group.content) return []
      return [
        {
          id: group.id,
          label: group.label,
          ...(group.priority !== undefined ? { priority: group.priority } : {}),
          ...(group.icon ? { icon: group.icon } : {}),
          buttons,
          list,
        },
      ]
    })
    return { id: tab.id, label: tab.label, contextual: tab.contextual, groups }
  })
}

/**
 * An open group's list: only what its buttons do not already show. A button's row leaves, a split
 * button's other variants and a toggle button's checked row included, and a section left empty goes
 * with it. A folded group keeps its full list (R6), since it draws no buttons.
 */
export const listBesideButtons = <I>(
  list: readonly RibbonListSection<I>[],
): RibbonListSection<I>[] =>
  list.flatMap((section) => {
    const rows = section.rows.filter((row) => !row.button)
    return rows.length ? [{ ...section, rows }] : []
  })

/** Where an action sits on the ribbon (Search and Reveal, M9). */
export interface RibbonLocation {
  tab: string
  tabLabel: string
  group: string
  groupLabel: string
  /** A row of the group's list only (Reveal opens the list, M9); false: a button. */
  listOnly: boolean
  /** The list section's heading, for a list-only row under one. */
  section?: string
}

/** The place of action `id` in `model` (the first, if the model lists it twice); else undefined. */
export function ribbonLocation(
  model: readonly RibbonTabModel<unknown>[],
  id: string,
): RibbonLocation | undefined {
  for (const tab of model)
    for (const group of tab.groups)
      for (const section of group.list) {
        const row = section.rows.find((r) => r.id === id)
        if (!row) continue
        return {
          tab: tab.id,
          tabLabel: tab.label,
          group: group.id,
          groupLabel: group.label,
          listOnly: !row.button,
          ...(section.title !== undefined ? { section: section.title } : {}),
        }
      }
  return undefined
}

/** The path Search shows for a ribbon place (M9): `View › Graphics`. */
export const ribbonLocationPath = (location: RibbonLocation): string =>
  `${location.tabLabel} › ${location.groupLabel}`

/** The menu actions living in File or the settings tile (`home`), in menu order (M2, M5). */
export const homeActions = <A extends { home?: RibbonHome }>(
  actions: readonly A[],
  home: RibbonHome,
): A[] => actions.filter((action) => action.home === home)

/** What the orphan check reads of an action definition. */
export interface RibbonPlacedAction {
  readonly id: string
  readonly surfaces: readonly ActionSurface[]
  readonly toolbar?: { readonly tab?: string; readonly group: string }
  readonly ribbon?: RibbonPlace
  readonly home?: RibbonHome
}

/**
 * The ids of the actions shown in the application menus today (surface `menu`) that have no ribbon
 * button (`toolbar.tab`), no list place (`ribbon`) and no `home` (M4): each app's test asserts
 * none, so no command is lost when the menu bar goes.
 */
export function unplacedMenuActions(actions: readonly RibbonPlacedAction[]): string[] {
  return actions
    .filter(
      (action) =>
        action.surfaces.includes('menu') && !action.toolbar?.tab && !action.ribbon && !action.home,
    )
    .map((action) => action.id)
}

/**
 * Places that name no tab or group of `tabs` (the app's tabs, its contextual tabs and, inside a
 * project, the shell's): `id: no tab x` or `id: no group y on tab x`. Empty when every place
 * exists; each app's test asserts it with its own table.
 */
export function ribbonPlaceProblems(
  actions: readonly RibbonPlacedAction[],
  tabs: readonly { readonly id: string; readonly groups: readonly RibbonGroupSpec[] }[],
): string[] {
  const problems: string[] = []
  const check = (id: string, tabId: string, groupId: string) => {
    const tab = tabs.find((t) => t.id === tabId)
    if (!tab) problems.push(`${id}: no tab ${tabId}`)
    else if (!tab.groups.some((g) => g.id === groupId))
      problems.push(`${id}: no group ${groupId} on tab ${tabId}`)
  }
  for (const action of actions) {
    if (action.toolbar?.tab) check(action.id, action.toolbar.tab, action.toolbar.group)
    if (action.ribbon) check(action.id, action.ribbon.tab, action.ribbon.group)
  }
  return problems
}
