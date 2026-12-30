/**
 * Shared shell menus (projects plan). Inside a project the menu bar is the shell's File first and
 * its Project, Window and Help last, constant whichever app is focused; the focused app's own menus
 * (Edit, View, Document, Markup, Measure, Takeoff for the PDF app; the builder's Insert and Design;
 * the Estimator's Estimate, Pricing, Output) swap in between.
 *
 * Each app lends its action registry through its `ApplicationMenu` (`actions`): its File actions
 * (New, Open, Save, Export, Recent) stay in File, under which the shell adds its project items; its
 * Help stays the app's Help (its search reads the app's actions); its Sets menu is left out (the
 * rail and the Project menu replace it). App dialogs stay in the apps. Outside a project there are
 * no shell items and the app's menus are as before.
 *
 * Pure: no React; `ui/application-menu.tsx` composes, `ui/shell-frame.tsx` provides the items.
 *
 * The ribbon: with the menu bar gone, the same items become the shell's places on the ribbon.
 * Project's are the **Project** tab, at the end of the app's tabs inside a project and the same in
 * every app; Window's are the **Window** group of the app's View tab; File's stay in the File menu
 * (`FileHistory`, `home: 'file'`). `withShellRibbon` adds them to the ribbon an app lends, as
 * `composeProjectMenus` adds them to its menus.
 */
import { createContext, useContext } from 'react'
import type { ColourIconId } from '../ui/colour-icons/action-icon'
import type { ResolvedAction, ToolbarItem } from './actions/registry'
import type { RibbonGroupSpec, ShownRibbonTab } from './actions/ribbon-places'
import type { LentRibbon } from './ui/ribbon/contracts'

/** The menus the shell owns inside a project. */
export type ShellMenuName = 'File' | 'Project' | 'Window'

/** One shell menu entry, in the shape of the apps' menu commands. */
export interface ShellMenuCommand {
  id: string
  label: string
  menu: ShellMenuName
  run: () => void
  disabled?: boolean
  checked?: boolean
  separator?: boolean
}

/** The app menus the shell replaces inside a project. */
const REPLACED_MENUS = new Set(['File', 'Help', 'Sets', 'Project', 'Window'])

/**
 * The menu bar inside a project: File, the app's own menus in its order (without File, Help and
 * Sets), then Project, Window and Help; and the actions: the app's (its Sets entries left out) with
 * the shell's File items after the app's File entries, and the Project and Window items.
 */
export function composeProjectMenus<M extends string, A extends { menu: M }>(
  appMenus: readonly M[],
  appActions: readonly A[],
  shellItems: readonly ShellMenuCommand[],
): { menus: string[]; actions: (A | ShellMenuCommand)[] } {
  const middle = appMenus.filter((menu) => !REPLACED_MENUS.has(menu))
  const kept = appActions.filter((action) => action.menu !== ('Sets' as M))
  const file = shellItems.filter((item) => item.menu === 'File')
  const fileItems = file.map((item, index) =>
    index === 0 && kept.some((action) => action.menu === ('File' as M))
      ? { ...item, separator: true }
      : item,
  )
  const lastFile = kept.reduce(
    (last, action, index) => (action.menu === ('File' as M) ? index : last),
    -1,
  )
  const actions: (A | ShellMenuCommand)[] =
    lastFile < 0
      ? [...fileItems, ...kept]
      : [...kept.slice(0, lastFile + 1), ...fileItems, ...kept.slice(lastFile + 1)]
  actions.push(...shellItems.filter((item) => item.menu !== 'File'))
  return {
    menus: [
      'File',
      ...middle,
      'Project',
      'Window',
      ...(appMenus.includes('Help' as M) ? ['Help'] : []),
    ],
    actions,
  }
}

/** The id of the shell's Project tab (M6); the apps' tables never use it. */
export const SHELL_PROJECT_TAB_ID = 'project'
/**
 * The id the apps give their View tab (`RibbonTabSpec.id`): the shell's Window group is added to
 * it (M6). Without a View tab the Window group goes on the Project tab.
 */
export const SHELL_VIEW_TAB_ID = 'view'
/** The shell's Window group (M6): the project's app tabs and End split. */
export const SHELL_WINDOW_GROUP: RibbonGroupSpec = { id: 'window', label: 'Window' }

/**
 * The shell's Project tab (M6; today's Project menu): Project (the overview, Close project), Projects (All
 * projects…, the recent projects in its list) and Settings (Project settings…, People and roles…).
 */
export const SHELL_PROJECT_TAB: ShownRibbonTab = {
  id: SHELL_PROJECT_TAB_ID,
  label: 'Project',
  groups: [
    { id: 'project', label: 'Project' },
    { id: 'projects', label: 'Projects' },
    { id: 'settings', label: 'Settings' },
  ],
  contextual: false,
}

/** Where a shell item sits on the ribbon: a button (with its icon), a list row, or File. */
type ShellPlace =
  | { kind: 'button'; tab: string; group: string; size: 'large' | 'small'; icon: ColourIconId }
  | { kind: 'list'; tab: string; group: string; section?: string }
  | { kind: 'file' }

/**
 * The fixed items of the shell's Project menu, by id (`ShellFrame`'s list), with their colour icon
 * ids (CI9). No icon is drawn for Close project or People: they take the nearest drawn ones (Close
 * window, Crews).
 */
const PROJECT_BUTTONS: Readonly<Record<string, { group: string; icon: ColourIconId }>> = {
  'shell.project.overview': { group: 'project', icon: 'doc-project' },
  'shell.project.close': { group: 'project', icon: 'close-window' },
  'shell.project.all': { group: 'projects', icon: 'projects' },
  'shell.project.settings': { group: 'settings', icon: 'settings' },
  'shell.project.people': { group: 'settings', icon: 'crews' },
}

/** The Window items' icon ids: End split side by side, every other a window (CI9). */
const windowIcon = (id: string): ColourIconId =>
  id === 'shell.window.end-split' ? 'layout-two-side' : 'new-window'

/**
 * The ribbon place of one shell item (M6): Project's fixed items are large buttons of the Project
 * tab and its recent projects rows of the Projects group's list (they change with every project
 * opened, so they are no buttons); Window's items small buttons of the Window group, on `windowTab`;
 * File's stay in File.
 */
export function shellRibbonPlace(item: ShellMenuCommand, windowTab: string): ShellPlace {
  if (item.menu === 'File') return { kind: 'file' }
  if (item.menu === 'Window')
    return {
      kind: 'button',
      tab: windowTab,
      group: SHELL_WINDOW_GROUP.id,
      size: 'small',
      icon: windowIcon(item.id),
    }
  const button = PROJECT_BUTTONS[item.id]
  if (button) return { kind: 'button', tab: SHELL_PROJECT_TAB_ID, size: 'large', ...button }
  return { kind: 'list', tab: SHELL_PROJECT_TAB_ID, group: 'projects', section: 'Recent projects' }
}

/**
 * The shown tabs with the shell's (M6): the Window group added to the View tab (or, without one,
 * to the Project tab), and the Project tab after the app's own tabs, before its contextual tabs
 * (which stay last, R10); an app's own Project tab is merged into it. Without a project (`items`
 * null) the tabs as they are.
 */
export function shellRibbonTabs(
  tabs: readonly ShownRibbonTab[],
  items: readonly ShellMenuCommand[] | null,
): ShownRibbonTab[] {
  if (!items) return [...tabs]
  const hasView = tabs.some((tab) => tab.id === SHELL_VIEW_TAB_ID && !tab.contextual)
  const withWindow = (tab: ShownRibbonTab): ShownRibbonTab =>
    tab.groups.some((group) => group.id === SHELL_WINDOW_GROUP.id)
      ? tab
      : { ...tab, groups: [...tab.groups, SHELL_WINDOW_GROUP] }
  const own = tabs
    .filter((tab) => !tab.contextual && tab.id !== SHELL_PROJECT_TAB_ID)
    .map((tab) => (tab.id === SHELL_VIEW_TAB_ID ? withWindow(tab) : tab))
  // An app with a Project tab of its own (the PDF app's Project menu) shares the id: inside a
  // project the two are one tab, the app's groups first, then the shell's not already there (groups
  // merge by id, so a button of either lands in the same group); outside a project the app's tab
  // shows alone.
  const appProject = tabs.find((tab) => tab.id === SHELL_PROJECT_TAB_ID && !tab.contextual)
  const merged: ShownRibbonTab = appProject
    ? {
        ...appProject,
        groups: [
          ...appProject.groups,
          ...SHELL_PROJECT_TAB.groups.filter(
            (group) => !appProject.groups.some((own) => own.id === group.id),
          ),
        ],
      }
    : SHELL_PROJECT_TAB
  const project = hasView ? merged : withWindow(merged)
  return [...own, project, ...tabs.filter((tab) => tab.contextual)]
}

/**
 * The shell's items as the ribbon reads actions (`RibbonActions`): the buttons as toolbar items
 * (a checked item pressed) and every item as a menu action with its `ribbon` place, or `home:
 * 'file'` for File's, so the group lists and Search find them (M6, M9).
 */
export function shellRibbonActions(
  items: readonly ShellMenuCommand[],
  windowTab: string = SHELL_VIEW_TAB_ID,
): { toolbar: ToolbarItem<ColourIconId>[]; menu: ResolvedAction[] } {
  const toolbar: ToolbarItem<ColourIconId>[] = []
  const menu: ResolvedAction[] = []
  for (const item of items) {
    const place = shellRibbonPlace(item, windowTab)
    const disabled = !!item.disabled
    menu.push({
      id: item.id,
      label: item.label,
      menu: item.menu,
      run: item.run,
      surfaces: ['menu'],
      ...(disabled ? { disabled } : {}),
      ...(item.checked !== undefined ? { checked: item.checked } : {}),
      ...(item.separator ? { separator: true } : {}),
      ...(place.kind === 'button' ? { icon: place.icon } : {}),
      ...(place.kind === 'file'
        ? { home: 'file' as const }
        : place.kind === 'list'
          ? {
              ribbon: {
                tab: place.tab,
                group: place.group,
                ...(place.section ? { section: place.section } : {}),
              },
            }
          : {}),
    })
    if (place.kind === 'button')
      toolbar.push({
        id: item.id,
        tab: place.tab,
        group: place.group,
        size: place.size,
        label: item.label,
        icon: place.icon,
        disabled,
        ...(item.checked !== undefined ? { pressed: item.checked } : {}),
        run: item.run,
      })
  }
  return { toolbar, menu }
}

/**
 * The ribbon an app lends with the shell's places inside a project (M6): the tabs of
 * `shellRibbonTabs` and the actions of `shellRibbonActions` after the app's. Outside a project
 * (`items` null) the lent ribbon unchanged. The frame applies it to what it draws.
 */
export function withShellRibbon<I>(
  ribbon: LentRibbon<I>,
  items: readonly ShellMenuCommand[] | null,
): LentRibbon<I | ColourIconId> {
  if (!items) return ribbon
  const tabs = shellRibbonTabs(ribbon.tabs, items)
  const windowTab = tabs.some((tab) => tab.id === SHELL_VIEW_TAB_ID)
    ? SHELL_VIEW_TAB_ID
    : SHELL_PROJECT_TAB_ID
  const shell = shellRibbonActions(items, windowTab)
  return {
    ...ribbon,
    tabs,
    actions: {
      toolbar: [...ribbon.actions.toolbar, ...shell.toolbar],
      menu: [...ribbon.actions.menu, ...shell.menu],
    },
  }
}

const ShellMenusContext = createContext<readonly ShellMenuCommand[] | null>(null)
/** The shell's menu items while a project is shown (`ShellFrame`); null outside a project. */
export const ShellMenusProvider = ShellMenusContext.Provider

export function useShellMenus(): readonly ShellMenuCommand[] | null {
  return useContext(ShellMenusContext)
}
