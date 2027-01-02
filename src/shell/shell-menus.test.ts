import { describe, expect, it } from 'vitest'
import { colourIconSpec } from '../ui/colour-icons'
import '../ui/colour-icons/app-icons'
import { ribbonModel, type ShownRibbonTab } from './actions/ribbon-places'
import {
  composeProjectMenus,
  SHELL_PROJECT_TAB_ID,
  SHELL_WINDOW_GROUP,
  type ShellMenuCommand,
  shellRibbonActions,
  shellRibbonTabs,
  withShellRibbon,
} from './shell-menus'
import type { LentRibbon } from './ui/ribbon/contracts'

const run = () => {}
const app = (id: string, menu: string) => ({ id, label: id, menu, run })
const shell = (id: string, menu: ShellMenuCommand['menu']): ShellMenuCommand => ({
  id,
  label: id,
  menu,
  run,
})

describe('composeProjectMenus', () => {
  const menus = ['File', 'Edit', 'View', 'Document', 'Sets', 'Markup', 'Help']
  const actions = [
    app('save', 'File'),
    app('export', 'File'),
    app('undo', 'Edit'),
    app('manage-sets', 'Sets'),
    app('help', 'Help'),
  ]
  const items = [
    shell('open-project', 'File'),
    shell('overview', 'Project'),
    shell('end-split', 'Window'),
  ]

  it('frames the app menus with the shell File, Project, Window and Help', () => {
    expect(composeProjectMenus(menus, actions, items).menus).toEqual([
      'File',
      'Edit',
      'View',
      'Document',
      'Markup',
      'Project',
      'Window',
      'Help',
    ])
  })

  it('keeps the app File actions first, the shell File items after, and drops Sets', () => {
    const ids = composeProjectMenus(menus, actions, items).actions.map((action) => action.id)
    expect(ids).toEqual(['save', 'export', 'open-project', 'undo', 'help', 'overview', 'end-split'])
    const open = composeProjectMenus(menus, actions, items).actions.find(
      (action) => action.id === 'open-project',
    )
    expect(open).toMatchObject({ separator: true })
  })
})

describe('the shell ribbon (M6)', () => {
  const tab = (id: string, contextual = false): ShownRibbonTab => ({
    id,
    label: id,
    groups: [{ id: `${id}-group`, label: id }],
    contextual,
  })
  const items: ShellMenuCommand[] = [
    shell('shell.file.open-project', 'File'),
    shell('shell.project.overview', 'Project'),
    { ...shell('shell.project.recent.a', 'Project'), checked: true, separator: true },
    shell('shell.project.all', 'Project'),
    shell('shell.project.settings', 'Project'),
    { ...shell('shell.window.tab.design', 'Window'), checked: true },
    { ...shell('shell.window.end-split', 'Window'), disabled: true },
  ]

  it('adds nothing outside a project', () => {
    const tabs = [tab('build'), tab('view')]
    expect(shellRibbonTabs(tabs, null)).toEqual(tabs)
    const lent: LentRibbon = { app: 'design', tabs, actions: { toolbar: [], menu: [] } }
    expect(withShellRibbon(lent, null)).toBe(lent)
  })

  it('puts Project after the app tabs, before contextual ones, and Window on View', () => {
    const tabs = shellRibbonTabs([tab('build'), tab('view'), tab('wall', true)], items)
    expect(tabs.map((t) => t.id)).toEqual(['build', 'view', SHELL_PROJECT_TAB_ID, 'wall'])
    expect(tabs[1]!.groups.map((g) => g.id)).toEqual(['view-group', SHELL_WINDOW_GROUP.id])
    expect(tabs[2]!.groups.map((g) => g.id)).toEqual(['project', 'projects', 'settings'])
  })

  it('merges an app’s own Project tab with the shell’s, by group id (the PDF app)', () => {
    const own = {
      id: SHELL_PROJECT_TAB_ID,
      label: 'Project',
      groups: [
        { id: 'project', label: 'Project' },
        { id: 'sheets', label: 'Sheets' },
      ],
      contextual: false,
    }
    const tabs = shellRibbonTabs([own, tab('view')], items)
    expect(tabs.map((t) => t.id)).toEqual(['view', SHELL_PROJECT_TAB_ID])
    expect(tabs[1]!.groups.map((g) => g.id)).toEqual(['project', 'sheets', 'projects', 'settings'])
    expect(shellRibbonTabs([own, tab('view')], null).map((t) => t.id)).toEqual([
      SHELL_PROJECT_TAB_ID,
      'view',
    ])
  })

  it('puts Window on the Project tab when the app has no View tab', () => {
    const tabs = shellRibbonTabs([tab('estimate')], items)
    expect(tabs.at(-1)!.groups.map((g) => g.id)).toContain(SHELL_WINDOW_GROUP.id)
  })

  it('places every item: buttons, recent projects as list rows, File at home', () => {
    const { toolbar, menu } = shellRibbonActions(items)
    expect(toolbar.map((item) => [item.id, item.tab, item.group, item.size])).toEqual([
      ['shell.project.overview', 'project', 'project', 'large'],
      ['shell.project.all', 'project', 'projects', 'large'],
      ['shell.project.settings', 'project', 'settings', 'large'],
      ['shell.window.tab.design', 'view', 'window', 'small'],
      ['shell.window.end-split', 'view', 'window', 'small'],
    ])
    expect(toolbar.find((item) => item.id === 'shell.window.tab.design')?.pressed).toBe(true)
    expect(toolbar.find((item) => item.id === 'shell.window.end-split')?.disabled).toBe(true)
    expect(menu.find((a) => a.id === 'shell.file.open-project')?.home).toBe('file')
    expect(menu.find((a) => a.id === 'shell.project.recent.a')?.ribbon).toEqual({
      tab: 'project',
      group: 'projects',
      section: 'Recent projects',
    })
    expect(menu).toHaveLength(items.length)
  })

  it('gives every shell button a drawn colour icon, and its menu entry the same one (CI6, CI9)', () => {
    const { toolbar, menu } = shellRibbonActions([
      ...items,
      shell('shell.project.close', 'Project'),
      shell('shell.project.people', 'Project'),
    ])
    for (const item of toolbar) {
      expect(colourIconSpec(item.icon!), item.id).not.toBeUndefined()
      expect(menu.find((a) => a.id === item.id)?.icon).toBe(item.icon)
    }
    // A list row (a recent project) and File's items have no icon.
    expect(menu.find((a) => a.id === 'shell.project.recent.a')).not.toHaveProperty('icon')
    expect(menu.find((a) => a.id === 'shell.file.open-project')).not.toHaveProperty('icon')
  })

  it('lends a ribbon whose model shows the Project tab and the Window group', () => {
    const lent: LentRibbon = {
      app: 'pdf',
      tabs: [tab('markup'), tab('view')],
      actions: { toolbar: [], menu: [] },
    }
    const model = ribbonModel(withShellRibbon(lent, items).actions, withShellRibbon(lent, items))
    const project = model.find((t) => t.id === SHELL_PROJECT_TAB_ID)!
    expect(project.groups.map((g) => g.id)).toEqual(['project', 'projects', 'settings'])
    const projects = project.groups.find((g) => g.id === 'projects')!
    expect(projects.list.map((s) => s.title)).toEqual([undefined, 'Recent projects'])
    const view = model.find((t) => t.id === 'view')!
    expect(view.groups.find((g) => g.id === 'window')?.buttons).toHaveLength(2)
  })
})
