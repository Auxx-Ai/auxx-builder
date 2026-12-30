import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '../../../ui/components/tooltip'
import type { ProjectSwitcherValue } from '../project-switcher'
import { ProjectSwitcherProvider } from '../project-switcher'
import { DocumentCrumb, saveStatusText, saveStatusTone } from './document-crumb'
import { createMenuStructure } from '../../actions/menu-structure'
import type { AppBarMenus } from '../../app-bar'
import { FileHistory, fileHistoryCommands } from './file-history'
import { isSearchHelpKey, SettingsTile, settingsTileEntries } from './settings-tile'
import { PERSONAL_WORKSPACE, resetActiveWorkspaceForTests } from '../../active-workspace'
import {
  resetWorkspaceSwitcherForTests,
  setWorkspaceChoices,
  workspaceChoicesOf,
} from '../../workspace-switcher'
import {
  chooseHubApp,
  HUB_RECENT_LIMIT,
  hubWorkspaces,
  WorkspaceTile,
  workspaceHub,
} from './workspace-tile'

/** An app's lent menus with no entries. */
const fileMenus = (): AppBarMenus => ({
  menus: ['File'],
  structure: createMenuStructure([], []),
  onPaletteOpenChange: () => {},
  actions: [],
})

const projects = (over: Partial<ProjectSwitcherValue> = {}): ProjectSwitcherValue => ({
  current: null,
  recent: [{ id: 'b', name: 'Mission Bay' }],
  onAllProjects: () => {},
  onOpenProject: () => {},
  onProjectSettings: () => {},
  ...over,
})

describe('the workspace hub (R3, R17, M13, WTF1)', () => {
  const base = { home: true, library: true, switchable: true, projects: null } as const

  it('lists the three apps with their tabs, the open one current (+9 cases)', () => {
    // lists the three apps with their tabs, the open one current
    {
      const hub = workspaceHub({ ...base, current: 'pdf' })
      expect(hub.apps.map((app) => [app.kind, app.current])).toEqual([
        ['design', false],
        ['pdf', true],
        ['estimate', false],
      ])
      expect(hub.apps[1]!.tabs).toContain('Takeoff')
      expect(hub.menu).toBe(true)
    }
    // takes the current app's tabs from its ribbon when given
    {
      const hub = workspaceHub({ ...base, current: 'design', tabs: ['Sheet', 'View'] })
      expect(hub.apps[0]!.tabs).toEqual(['Sheet', 'View'])
      expect(hub.apps[1]!.tabs).not.toEqual(['Sheet', 'View'])
    }
    // keeps only the offered apps and the open one
    {
      const hub = workspaceHub({ ...base, current: 'design', apps: ['estimate'] })
      expect(hub.apps.map((app) => app.kind)).toEqual(['design', 'estimate'])
    }
    // puts the current project first and leaves out the open document
    {
      const open = { id: 'a', name: '100 Main St' }
      const recent = Array.from({ length: 8 }, (_, i) => ({
        key: `d${i}`,
        name: `Doc ${i}`,
        kind: 'pdf' as const,
        open: () => {},
        ...(i === 0 ? { current: true } : {}),
      }))
      const hub = workspaceHub({
        ...base,
        current: 'design',
        projects: projects({ current: open, onSettings: () => {} }),
        recent,
      })
      expect(hub.projects?.recent.map((p) => p.id)).toEqual(['a', 'b'])
      expect(hub.recent).toHaveLength(HUB_RECENT_LIMIT)
      expect(hub.recent[0]!.key).toBe('d1')
    }
    // has no Home on the home screen
    {
      expect(workspaceHub({ ...base, current: 'home' }).home).toBe(false)
    }
    // is File alone in the embed (M13, WTF6): a menu only with the app's menus
    {
      const embed = { ...base, current: 'design', embed: true, projects: projects() } as const
      expect(workspaceHub(embed)).toMatchObject({
        menu: false,
        home: false,
        library: false,
        projects: null,
      })
      expect(workspaceHub({ ...embed, file: true }).menu).toBe(true)
    }
    // opens no menu with nothing to offer
    {
      const hub = workspaceHub({
        current: 'design',
        home: false,
        library: false,
        switchable: false,
        projects: null,
      })
      expect(hub.menu).toBe(false)
      // The app's File entries alone give it one (WTF1).
      expect(
        workspaceHub({
          ...base,
          home: false,
          library: false,
          switchable: false,
          current: 'design',
          file: true,
        }).menu,
      ).toBe(true)
    }
    // shows the chosen app inside a project, else switches to another app
    {
      const inProject = vi.fn()
      const onSwitch = vi.fn()
      expect(chooseHubApp('estimate', 'design', inProject, onSwitch)).toBe(true)
      expect(inProject).toHaveBeenCalledWith('estimator')
      expect(chooseHubApp('estimate', 'pdf', undefined, onSwitch)).toBe(true)
      expect(onSwitch).toHaveBeenCalledWith('estimate')
      expect(chooseHubApp('pdf', 'pdf', undefined, onSwitch)).toBe(false)
      expect(inProject).toHaveBeenCalledTimes(1)
      expect(onSwitch).toHaveBeenCalledTimes(1)
    }
    // renders the File trigger (WTF1), in the embed only with the app's menus
    {
      const menu = renderToStaticMarkup(
        createElement(WorkspaceTile, { current: 'pdf', onSwitch: () => {} }),
      )
      expect(menu).toContain('data-workspace-tile="pdf"')
      expect(menu).toContain('aria-haspopup="menu"')
      expect(menu).toContain('data-file-menu=""')
      expect(menu).toContain('data-ribbon-home="file"')
      const embed = (props: object) =>
        renderToStaticMarkup(
          createElement(WorkspaceTile, {
            current: 'design',
            onSwitch: () => {},
            embed: true,
            ...props,
          }),
        )
      expect(embed({})).not.toContain('aria-haspopup')
      expect(embed({ menus: fileMenus() })).toContain('data-file-menu=""')
    }
    // folds the shown project into the tile (WTF5): its name on the face and in the trigger's name
    {
      const html = renderToStaticMarkup(
        createElement(
          ProjectSwitcherProvider,
          { value: projects({ current: { id: 'a', name: '100 Main St' }, onLeave: () => {} }) },
          createElement(WorkspaceTile, { current: 'design' }),
        ),
      )
      expect(html).toContain('>100 Main St<')
      expect(html).toContain('100 Main St: switch app or project')
      expect(html).not.toContain('data-workspace-column')
    }
  })
})

describe('the workspace switcher in the hub (WS9)', () => {
  const choices = workspaceChoicesOf([
    { id: 'me', name: 'Maria', personal: true },
    { id: 'acme', name: 'Acme Builders', personal: false },
  ])
  afterEach(() => {
    resetWorkspaceSwitcherForTests()
    resetActiveWorkspaceForTests()
  })

  it('names the active workspace and checks it; settings open its organization', () => {
    expect(hubWorkspaces(choices, 'acme')).toMatchObject({
      name: 'Acme Builders',
      settingsOrgId: 'acme',
      choices: [
        { id: PERSONAL_WORKSPACE, name: 'Personal', active: false },
        { id: 'acme', active: true },
      ],
    })
    expect(hubWorkspaces(choices, PERSONAL_WORKSPACE)).toMatchObject({
      name: 'Personal',
      settingsOrgId: 'me',
    })
    // Being lost (WS16): no row is checked and there are no settings to open.
    expect(hubWorkspaces(choices, 'gone')).toMatchObject({
      name: 'Workspace',
      settingsOrgId: null,
    })
    expect(hubWorkspaces(null, PERSONAL_WORKSPACE)).toBeNull()
  })

  it('is in the hub only when given, never in the embed', () => {
    const base = { current: 'pdf', home: false, library: false, switchable: false, projects: null }
    const workspaces = { choices, active: PERSONAL_WORKSPACE }
    const hub = workspaceHub({ ...base, current: 'pdf', workspaces })
    expect(hub.menu).toBe(true)
    expect(hub.workspaces?.name).toBe('Personal')
    expect(workspaceHub({ ...base, current: 'pdf' }).workspaces).toBeNull()
    expect(workspaceHub({ ...base, current: 'pdf', workspaces, embed: true }).workspaces).toBeNull()
  })

  it("reads the active workspace's name on the home screen's tile only (WS9, mockup 4.3)", () => {
    const tile = (current: 'home' | 'design') =>
      renderToStaticMarkup(createElement(WorkspaceTile, { current, onSwitch: () => {} }))
    expect(tile('home')).not.toContain('data-workspace-name="personal"')
    setWorkspaceChoices(choices)
    expect(tile('home')).toContain('data-workspace-name="personal"')
    // An app's tile shows the File pill; the workspace is named in its menu and accessible name.
    expect(tile('design')).not.toContain('data-workspace-name')
    expect(tile('design')).toContain('Personal workspace')
  })
})

describe('the settings tile (R17, M5)', () => {
  const run = () => {}
  it('takes settings-homed entries and Help', () => {
    const { settings, help } = settingsTileEntries([
      { id: 'a', label: 'a', menu: 'File', run },
      { id: 'b', label: 'b', menu: 'Design', run, home: 'settings' as const },
      { id: 'c', label: 'c', menu: 'Help', run },
      { id: 'd', label: 'd', menu: 'Help', run, home: 'help' as const },
      { id: 'e', label: 'e', menu: 'Help', run, home: 'file' as const },
    ])
    expect(settings.map((a) => a.id)).toEqual(['b'])
    expect(help.map((a) => a.id)).toEqual(['c', 'd'])
  })

  it('knows ⇧⌘/ and Ctrl ⇧ /', () => {
    const key = {
      key: '?',
      code: 'Slash',
      shiftKey: true,
      metaKey: true,
      ctrlKey: false,
      altKey: false,
    }
    expect(isSearchHelpKey(key)).toBe(true)
    expect(isSearchHelpKey({ ...key, metaKey: false, ctrlKey: true })).toBe(true)
    expect(isSearchHelpKey({ ...key, shiftKey: false })).toBe(false)
    expect(isSearchHelpKey({ ...key, metaKey: false })).toBe(false)
    expect(isSearchHelpKey({ ...key, code: 'KeyK', key: 'K' })).toBe(false)
  })

  it('opens its own menu without an account', () => {
    const html = renderToStaticMarkup(createElement(SettingsTile, { kind: 'estimate' }))
    expect(html).toContain('data-settings-tile="estimate"')
    expect(html).toContain('aria-label="Settings"')
  })
})

describe('Undo, Redo and Save (M3, WTF1)', () => {
  const run = () => {}
  it("finds each app's Undo, Redo and manual Save", () => {
    expect(
      fileHistoryCommands([
        { id: 'undo', run },
        { id: 'redo', run },
        { id: 'file-save', run },
      ]),
    ).toMatchObject({ undo: { id: 'undo' }, redo: { id: 'redo' }, save: { id: 'file-save' } })
    const estimator = fileHistoryCommands([{ id: 'edit.undo' }, { id: 'edit.redo' }])
    expect(estimator).toMatchObject({ undo: { id: 'edit.undo' }, redo: { id: 'edit.redo' } })
    expect(estimator.save).toBeUndefined()
    expect(fileHistoryCommands([{ id: 'desktop-file-save' }]).save?.id).toBe('desktop-file-save')
    // The project overview's own Undo and Redo (its Edit menu before the ribbon).
    expect(fileHistoryCommands([{ id: 'overview.undo' }, { id: 'overview.redo' }])).toMatchObject({
      undo: { id: 'overview.undo' },
      redo: { id: 'overview.redo' },
    })
  })

  it('uses current history availability', () => {
    let reason: string | null = 'blocked'
    const menus: AppBarMenus = {
      menus: ['File'],
      structure: createMenuStructure([], []),
      onPaletteOpenChange: vi.fn(),
      actions: [
        {
          id: 'undo',
          menu: 'Edit',
          label: 'Undo',
          run: vi.fn(),
          liveDisabled: { read: () => reason, subscribe: () => () => {} },
        },
      ],
    }
    const button = () =>
      renderToStaticMarkup(
        createElement(TooltipProvider, null, createElement(FileHistory, { menus })),
      ).match(/<button[^>]*data-file-history="undo"[^>]*>/)?.[0]
    expect(button()).toMatch(/ disabled=/)
    reason = null
    expect(button()).not.toMatch(/ disabled=/)
  })

  it('renders Undo and Redo disabled while nothing is lent, and no File (WTF1)', () => {
    const html = renderToStaticMarkup(
      createElement(TooltipProvider, null, createElement(FileHistory, {})),
    )
    expect(html).not.toContain('data-file-menu')
    expect(html).toContain('aria-label="Undo"')
    expect(html).toContain('aria-label="Redo"')
    expect(html).not.toContain('aria-label="Save"')
  })
})

describe('the document crumb (R17)', () => {
  it("words and colours the save state as the app bar's", () => {
    expect(saveStatusText(undefined)).toBe('Saved')
    expect(saveStatusText('conflict')).toBe('Saving paused')
    expect(saveStatusTone('saving')).toBe('saving')
    expect(saveStatusTone('failed')).toBe('attention')
    expect(saveStatusTone('saved')).toBe('saved')
  })

  it('shows project / document with its status and the name field', () => {
    const html = renderToStaticMarkup(
      createElement(DocumentCrumb, {
        project: '100 Main St',
        title: {
          id: 'd1',
          name: 'Garage A',
          hasDocument: true,
          editable: true,
          onRename: () => null,
          saveState: 'saving',
        },
      }),
    )
    expect(html).toContain('100 Main St')
    expect(html).toContain('aria-label="Design name"')
    expect(html).toContain('value="Garage A"')
    expect(html).toContain('Saving…')
  })
})
