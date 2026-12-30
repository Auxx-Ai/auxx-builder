import { describe, expect, it } from 'vitest'
import { type ActionDefinition, registryProblems, resolveActions, resolveToolbar } from './registry'
import {
  homeActions,
  listBesideButtons,
  ribbonLocation,
  ribbonLocationPath,
  ribbonModel,
  ribbonPlaceProblems,
  type ShownRibbonTab,
  unplacedMenuActions,
} from './ribbon-places'
import { createMenuStructure } from './menu-structure'
import type { MenuAction } from './menu-structure'
import { vi } from 'vitest'
import {
  actionHandlers,
  actionsOn,
  canvasKeyAction,
  completesChord,
  findAction,
  shortcutHelpRows,
  startsChord,
  toolbarButtons,
  toolbarEntries,
  actionShortcutOf,
} from './registry'

interface State {
  wall: boolean
}
type Definition = ActionDefinition<State, string[], State, string, string>

const run = (id: string) => (calls: string[]) => void calls.push(id)
const off = () => false

const DEFINITIONS: Definition[] = [
  {
    id: 'wall',
    menu: 'Insert',
    label: 'Wall',
    bindings: [{ chord: 'wl' }],
    icon: 'wall-icon',
    surfaces: ['menu'],
    toolbar: { tab: 'build', group: 'model', disabled: off },
    run: run('wall'),
  },
  {
    id: 'mirror-pick',
    menu: 'Edit',
    label: 'Mirror - Pick axis',
    bindings: [{ chord: 'mm' }],
    surfaces: ['menu'],
    toolbar: { tab: 'modify', group: 'transform', menu: 'mirror', size: 'small', disabled: off },
    run: run('mirror-pick'),
  },
  {
    id: 'mirror-draw',
    menu: 'Edit',
    label: 'Mirror - Draw axis',
    bindings: [{ chord: 'dm' }],
    surfaces: ['menu'],
    toolbar: { tab: 'modify', group: 'transform', menu: 'mirror', disabled: off },
    run: run('mirror-draw'),
  },
  {
    id: 'move',
    menu: 'Edit',
    label: 'Move',
    bindings: [{ chord: 'mv' }],
    surfaces: ['menu'],
    disabled: (s) => !s.wall,
    disabledReason: () => 'Select something to move',
    toolbar: {
      tab: 'modify',
      group: 'transform',
      order: -1,
      disabled: (s) => !s.wall,
      disabledReason: () => 'Select something to move',
    },
    run: run('move'),
  },
  {
    id: 'select-all',
    menu: 'Edit',
    label: 'Select all',
    bindings: [{ chord: 'sa' }],
    surfaces: ['menu'],
    ribbon: { tab: 'modify', group: 'transform' },
    run: run('select-all'),
  },
  {
    id: 'pin',
    menu: 'Edit',
    label: 'Pin',
    surfaces: ['menu'],
    checked: (s) => s.wall,
    ribbon: { tab: 'modify', group: 'transform', section: 'Lock' },
    run: run('pin'),
  },
  {
    id: 'edit-profile',
    menu: 'Edit',
    label: 'Edit profile',
    surfaces: ['menu'],
    ribbon: { tab: 'wall', group: 'shape' },
    run: run('edit-profile'),
  },
  {
    id: 'export',
    menu: 'File',
    label: 'Export',
    surfaces: ['menu'],
    home: 'file',
    run: run('export'),
  },
  {
    id: 'shortcuts',
    menu: 'Help',
    label: 'Keyboard shortcuts',
    surfaces: ['menu'],
    home: 'help',
    run: run('shortcuts'),
  },
  // A floating scene toolbar button: a toolbar slot with no tab is not on the ribbon.
  {
    id: 'zoom-in',
    label: 'Zoom in',
    surfaces: [],
    toolbar: { group: 'zoom', disabled: off },
    run: run('zoom-in'),
  },
  {
    id: 'orphan',
    menu: 'View',
    label: 'Orphan',
    surfaces: ['menu'],
    run: run('orphan'),
  },
]

const TABS: ShownRibbonTab[] = [
  { id: 'build', label: 'Build', contextual: false, groups: [{ id: 'model', label: 'Model' }] },
  {
    id: 'modify',
    label: 'Modify',
    contextual: false,
    groups: [
      { id: 'transform', label: 'Transform' },
      { id: 'empty', label: 'Empty' },
    ],
  },
]

function resolved(state: State) {
  const calls: string[] = []
  const handlers = Object.fromEntries(
    DEFINITIONS.map((definition) => [definition.id, () => definition.run(calls)]),
  )
  return {
    calls,
    actions: {
      toolbar: resolveToolbar(DEFINITIONS, state, handlers),
      menu: resolveActions(DEFINITIONS, state, handlers, 'Edit'),
    },
  }
}

describe('ribbonModel', () => {
  it('retains a page-scoped disabled source on its ribbon row (+7 cases)', () => {
    // retains a page-scoped disabled source on its ribbon row
    {
      const { actions } = resolved({ wall: false })
      const source = { subscribe: () => () => {}, read: () => 'First sheet' }
      actions.menu = actions.menu.map((action) =>
        action.id === 'select-all' ? { ...action, liveDisabled: source } : action,
      )
      const model = ribbonModel(actions, { tabs: TABS })
      const rows = model.flatMap((tab) =>
        tab.groups.flatMap((group) => group.list.flatMap((section) => section.rows)),
      )
      expect(rows.find((row) => row.id === 'select-all')?.liveDisabled).toBe(source)
    }
    // builds tabs, groups and buttons from toolbar tabs, with split buttons gathered
    {
      const { actions } = resolved({ wall: false })
      const model = ribbonModel(actions, { tabs: TABS })
      expect(model.map((tab) => tab.id)).toEqual(['build', 'modify'])
      expect(model[0].groups[0].buttons).toMatchObject([
        { kind: 'item', size: 'large', item: { id: 'wall', icon: 'wall-icon', shortcut: 'WL' } },
      ])
      const transform = model[1].groups[0]
      expect(transform.buttons.map((entry) => entry.kind)).toEqual(['item', 'menu'])
      expect(transform.buttons[0]).toMatchObject({ item: { id: 'move', disabled: true } })
      expect(transform.buttons[1]).toMatchObject({ menu: 'mirror', size: 'small' })
      // A group with nothing in it is left out; the floating toolbar's slot is on no tab.
      expect(model[1].groups.map((group) => group.id)).toEqual(['transform'])
    }
    // gives a list-only row its action's icon and a group its own fold icon (CI6)
    {
      const definitions: Definition[] = [
        {
          id: 'attach',
          menu: 'Edit',
          label: 'Attach',
          icon: 'attach-plane',
          surfaces: ['menu'],
          ribbon: { tab: 'modify', group: 'model' },
          run: run('attach'),
        },
      ]
      const actions = {
        toolbar: resolveToolbar(definitions, { wall: false }, {}),
        menu: resolveActions(definitions, { wall: false }, {}, 'Edit'),
      }
      const tabs: ShownRibbonTab[] = [
        {
          id: 'modify',
          label: 'Modify',
          contextual: false,
          groups: [{ id: 'model', label: 'Model', icon: 'family-editor' }],
        },
      ]
      const [group] = ribbonModel(actions, { tabs })[0].groups
      expect(group.list[0].rows).toMatchObject([
        { id: 'attach', button: false, icon: 'attach-plane' },
      ])
      expect(group.icon).toBe('family-editor')
    }
    // lists every action of a group: buttons first, then list-only rows by section
    {
      const { actions, calls } = resolved({ wall: true })
      const [, modify] = ribbonModel(actions, { tabs: TABS })
      const list = modify.groups[0].list
      expect(list.map((section) => section.title)).toEqual([undefined, 'Lock'])
      expect(list[0].rows.map((row) => [row.id, row.button])).toEqual([
        ['move', true],
        ['mirror-pick', true],
        ['mirror-draw', true],
        ['select-all', false],
      ])
      expect(list[0].rows[0]).toMatchObject({ label: 'Move', shortcut: 'MV', disabled: false })
      expect(list[1].rows).toMatchObject([{ id: 'pin', checked: true, button: false }])
      list[1].rows[0].run()
      expect(calls).toEqual(['pin'])
      // An open group lists only what its buttons do not show, split variants included.
      expect(
        listBesideButtons(list).map((section) => [section.title, section.rows.map((r) => r.id)]),
      ).toEqual([
        [undefined, ['select-all']],
        ['Lock', ['pin']],
      ])
    }
    // gathers a submenu section, a button’s row with the list-only rows
    {
      const place = { tab: 'build', group: 'model', section: 'Tiles', submenu: true }
      const definitions: Definition[] = [
        {
          id: 'list',
          menu: 'View',
          label: 'List',
          surfaces: ['menu'],
          toolbar: { tab: 'build', group: 'model', disabled: off },
          ribbon: place,
          run: run('list'),
        },
        {
          id: 'cost',
          menu: 'View',
          label: 'Cost',
          surfaces: ['menu'],
          ribbon: place,
          run: run('cost'),
        },
      ]
      const tabs: ShownRibbonTab[] = [
        {
          id: 'build',
          label: 'Build',
          contextual: false,
          groups: [{ id: 'model', label: 'Model' }],
        },
      ]
      const state = { wall: false }
      const handlers = { list: () => undefined, cost: () => undefined }
      const [{ groups }] = ribbonModel(
        {
          toolbar: resolveToolbar(definitions, state, handlers),
          menu: resolveActions(definitions, state, handlers, 'Edit'),
        },
        { tabs },
      )
      expect(groups[0].list).toEqual([
        expect.objectContaining({
          title: 'Tiles',
          submenu: true,
          rows: [
            expect.objectContaining({ id: 'list', button: true }),
            expect.objectContaining({ id: 'cost', button: false }),
          ],
        }),
      ])
      // Still a button of the group, and Search finds it as one.
      expect(groups[0].buttons).toHaveLength(1)
    }
    // draws a slot label on the button and keeps the menu label in the list
    {
      const definitions: Definition[] = [
        {
          id: 'long',
          menu: 'Edit',
          label: 'A long menu label',
          surfaces: ['menu'],
          toolbar: { tab: 'modify', group: 'transform', label: 'Short', disabled: off },
          run: run('long'),
        },
      ]
      const state = { wall: false }
      const model = ribbonModel(
        {
          toolbar: resolveToolbar(definitions, state, { long: () => {} }),
          menu: resolveActions(definitions, state, { long: () => {} }, 'Edit'),
        },
        {
          tabs: [
            {
              id: 'modify',
              label: 'Modify',
              contextual: false,
              groups: [{ id: 'transform', label: 'Transform' }],
            },
          ],
        },
      )
      const [group] = model[0].groups
      const [entry] = group.buttons
      expect(entry.kind === 'item' && entry.item.label).toBe('Short')
      expect(group.list[0].rows[0].label).toBe('A long menu label')
    }
    // gives disabled rows their reason
    {
      const { actions } = resolved({ wall: false })
      const [, modify] = ribbonModel(actions, { tabs: TABS })
      expect(modify.groups[0].list[0].rows[0]).toMatchObject({
        id: 'move',
        disabled: true,
        disabledReason: 'Select something to move',
      })
    }
    // leaves out places on tabs that are not shown (an inactive contextual tab)
    {
      const { actions } = resolved({ wall: true })
      const contextual: ShownRibbonTab = {
        id: 'wall',
        label: 'Modify | Wall',
        contextual: true,
        groups: [{ id: 'shape', label: 'Shape' }],
      }
      const without = ribbonModel(actions, { tabs: TABS })
      expect(ribbonLocation(without, 'edit-profile')).toBeUndefined()
      const withTab = ribbonModel(actions, { tabs: [...TABS, contextual] })
      expect(withTab[2]).toMatchObject({ contextual: true, groups: [{ id: 'shape' }] })
      expect(ribbonLocation(withTab, 'edit-profile')).toMatchObject({ tab: 'wall', listOnly: true })
    }
  })
})

describe('ribbonLocation', () => {
  it('finds buttons and list rows with their path', () => {
    const { actions } = resolved({ wall: true })
    const model = ribbonModel(actions, { tabs: TABS })
    const wall = ribbonLocation(model, 'wall')
    expect(wall).toEqual({
      tab: 'build',
      tabLabel: 'Build',
      group: 'model',
      groupLabel: 'Model',
      listOnly: false,
    })
    expect(ribbonLocationPath(wall!)).toBe('Build › Model')
    expect(ribbonLocation(model, 'pin')).toMatchObject({ listOnly: true, section: 'Lock' })
    expect(ribbonLocation(model, 'export')).toBeUndefined()
  })
})

describe('homeActions', () => {
  it('lists the File and Help entries in menu order', () => {
    const { actions } = resolved({ wall: true })
    expect(homeActions(actions.menu, 'file').map((a) => a.id)).toEqual(['export'])
    expect(homeActions(actions.menu, 'help').map((a) => a.id)).toEqual(['shortcuts'])
    expect(homeActions(actions.menu, 'settings')).toEqual([])
  })
})

describe('unplacedMenuActions', () => {
  it('returns the menu actions with no button, list place or home', () => {
    expect(unplacedMenuActions(DEFINITIONS)).toEqual(['orphan'])
  })
})

describe('ribbonPlaceProblems', () => {
  it('reports places naming no tab or group of the table', () => {
    expect(ribbonPlaceProblems(DEFINITIONS, TABS)).toEqual(['edit-profile: no tab wall'])
    const bad: Definition = {
      id: 'stray',
      label: 'Stray',
      surfaces: [],
      toolbar: { tab: 'build', group: 'datum', disabled: off },
      run: run('stray'),
    }
    expect(ribbonPlaceProblems([bad], TABS)).toEqual(['stray: no group datum on tab build'])
  })
})

describe('registryProblems for ribbon places', () => {
  it('accepts the fixture', () => {
    expect(registryProblems(DEFINITIONS as never)).toEqual([])
  })

  it('refuses two places for one action and list places outside the menus', () => {
    const both: Definition = {
      id: 'both',
      menu: 'Edit',
      label: 'Both',
      surfaces: ['menu'],
      toolbar: { tab: 'build', group: 'model', disabled: off },
      ribbon: { tab: 'build', group: 'model' },
      home: 'file',
      run: run('both'),
    }
    const notInMenu: Definition = {
      id: 'hidden',
      label: 'Hidden',
      surfaces: ['context'],
      ribbon: { tab: 'build', group: 'model' },
      run: run('hidden'),
    }
    expect(registryProblems([both, notInMenu] as never)).toEqual([
      'both: a ribbon button has no list-only place',
      'both: an action with a home has no ribbon place',
      'hidden: a list-only ribbon place needs the menu surface',
    ])
  })

  it('keeps a split button within one tab and group', () => {
    const a: Definition = {
      id: 'a',
      label: 'A',
      surfaces: [],
      toolbar: { tab: 'build', group: 'model', menu: 'm', disabled: off },
      run: run('a'),
    }
    const b: Definition = { ...a, id: 'b', toolbar: { ...a.toolbar!, tab: 'modify' } }
    expect(registryProblems([a, b] as never)).toEqual([
      'b: toolbar menu m is in groups build/model and modify/model',
    ])
  })

  it('keeps one menu button an id of its own: one label, not also a split button', () => {
    const a: Definition = {
      id: 'a',
      label: 'A',
      surfaces: [],
      toolbar: {
        tab: 'build',
        group: 'model',
        menuButton: { id: 'styles', label: 'Styles' },
        disabled: off,
      },
      run: run('a'),
    }
    const b: Definition = {
      ...a,
      id: 'b',
      toolbar: { ...a.toolbar!, menuButton: { id: 'styles', label: 'Other' } },
    }
    const c: Definition = {
      ...a,
      id: 'c',
      toolbar: { tab: 'build', group: 'model', menu: 'styles', disabled: off },
    }
    const problems = registryProblems([a, b, c] as never)
    expect(problems).toHaveLength(2)
    expect(problems.every((problem) => problem.includes('toolbar menu styles'))).toBe(true)
    expect(registryProblems([a] as never)).toEqual([])
  })
})

describe('menu buttons (ribbon-toolbar.md R7a)', () => {
  const STYLES = { id: 'styles', label: 'Styles', icon: 'styles-icon' }
  const entry = (id: string, order: number, separator = false): Definition => ({
    id,
    menu: 'Design',
    label: id,
    surfaces: ['menu'],
    toolbar: {
      tab: 'manage',
      group: 'types',
      order,
      menuButton: STYLES,
      ...(separator ? { menuRow: { separator: true } } : {}),
      disabled: off,
    },
    run: run(id),
  })
  const button = (id: string, order: number): Definition => ({
    id,
    menu: 'Design',
    label: id,
    surfaces: ['menu'],
    toolbar: { tab: 'manage', group: 'types', order, disabled: off },
    run: run(id),
  })
  // Out of definition order, so the button's place and its list follow `order`.
  const definitions = [
    button('types', 1),
    entry('arrowheads', 2.8, true),
    button('parameters', 3),
    entry('line-patterns', 2.6),
    button('materials', 2),
    entry('fill-patterns', 2.7),
  ]
  const tabs: ShownRibbonTab[] = [
    { id: 'manage', label: 'Manage', contextual: false, groups: [{ id: 'types', label: 'Types' }] },
  ]
  const group = (pressed?: string) => {
    const handlers = Object.fromEntries(definitions.map((d) => [d.id, () => {}]))
    const toolbar = resolveToolbar(definitions, { wall: false }, handlers).map((item) =>
      item.id === pressed ? { ...item, pressed: true } : item,
    )
    const menu = resolveActions(definitions, { wall: false }, handlers, 'Design')
    return ribbonModel({ toolbar, menu }, { tabs })[0].groups[0]
  }

  it('gathers the entries into one button with its fixed label, between its neighbours', () => {
    const { buttons } = group()
    const places = buttons.map((b) => (b.kind === 'item' ? b.item.id : `menu:${b.menu}`))
    expect(places).toEqual(['types', 'materials', 'menu:styles', 'parameters'])
    const styles = buttons[2]
    expect(styles).toMatchObject({ kind: 'menu', button: STYLES })
    // The list in order, the separator on the entry that asks for it.
    expect(styles.kind === 'menu' && styles.items.map((item) => item.id)).toEqual([
      'line-patterns',
      'fill-patterns',
      'arrowheads',
    ])
    expect(
      styles.kind === 'menu' &&
        styles.items.filter((item) => item.menuRow?.separator).map((i) => i.id),
    ).toEqual(['arrowheads'])
  })

  it('keeps the fixed label whichever entry was used, unlike a split button', () => {
    const styles = group('arrowheads').buttons.find((b) => b.kind === 'menu')
    expect(styles).toMatchObject({ button: { label: 'Styles' } })
  })

  it('stays a menu button with a single entry', () => {
    const one = gatherOne()
    expect(one).toMatchObject([{ kind: 'menu', button: STYLES }])
  })

  it("lists every entry in the group's full list", () => {
    const rows = group().list.flatMap((section) => section.rows.map((row) => row.id))
    expect(rows).toEqual(expect.arrayContaining(['line-patterns', 'fill-patterns', 'arrowheads']))
  })

  function gatherOne() {
    const only = [entry('line-patterns', 1)]
    const toolbar = resolveToolbar(only, { wall: false }, { 'line-patterns': () => {} })
    return ribbonModel({ toolbar, menu: [] }, { tabs })[0].groups[0].buttons
  }
})

describe('menu-structure', () => {
  describe('searchMenuActions with ribbon places (ribbon-menus.md M9)', () => {
    const actions: MenuAction[] = [
      { id: 'vv', label: 'Visibility/Graphics', menu: 'View' },
      { id: 'detail', label: 'Fine', menu: 'View' },
      { id: 'wall', label: 'Draw wall', menu: 'Edit' },
    ]
    const places: Record<string, string> = { vv: 'View › Graphics', detail: 'View › Graphics' }
    const { searchMenuActions } = createMenuStructure<MenuAction>([], ['View', 'Edit'])
    const ids = (query: string, placeOf?: (a: MenuAction) => string | undefined) =>
      searchMenuActions(actions, query, placeOf).map((a) => a.id)

    it('finds an entry by the words of its Tab › Group path', () => {
      expect(ids('graphics')).toEqual(['vv'])
      expect(ids('graphics', (a) => places[a.id])).toEqual(['vv', 'detail'])
      expect(ids('view fine', (a) => places[a.id])).toEqual(['detail'])
    })

    it('keeps label matches first', () => {
      expect(ids('fine graphics', (a) => places[a.id])).toEqual(['detail'])
      expect(ids('draw', (a) => places[a.id])).toEqual(['wall'])
    })
  })
})

describe('registry', () => {
  interface State {
    ready: boolean
    count: number
  }
  interface Runtime {
    calls: string[]
  }
  interface Toolbar {
    busy: boolean
    active: string | null
  }
  type Definition = ActionDefinition<State, Runtime, Toolbar, string>

  const run = (id: string) => (rt: Runtime) => void rt.calls.push(id)
  const DEFINITIONS: Definition[] = [
    {
      id: 'open',
      menu: 'File',
      label: 'Open',
      surfaces: ['menu'],
      run: run('open'),
    },
    {
      id: 'count',
      menu: 'View',
      label: (s) => `Count (${s.count})`,
      separator: true,
      surfaces: ['menu', 'context-view'],
      checked: (s) => s.count > 0,
      run: run('count'),
    },
    {
      id: 'move',
      menu: 'Edit',
      label: 'Move',
      bindings: [{ chord: 'mv' }],
      icon: 'move-icon',
      help: { text: 'Move things' },
      surfaces: ['menu', 'context'],
      disabled: (s) => !s.ready,
      toolbar: {
        group: 'transform',
        order: 2,
        text: 'Move',
        disabled: (t) => t.busy,
        pressed: (t) => t.active === 'move',
      },
      run: run('move'),
    },
    {
      id: 'align',
      menu: 'Edit',
      label: 'Align sides',
      bindings: [{ chord: 'al' }],
      help: { text: 'Align things' },
      surfaces: ['menu', 'context'],
      toolbar: {
        group: 'modify',
        order: 1,
        text: 'Align',
        disabled: () => false,
        pressed: (t) => t.active === 'align',
      },
      run: run('align'),
    },
    {
      id: 'select',
      label: 'Select',
      bindings: [{ key: 'v' }],
      surfaces: [],
      toolbar: { group: 'draw', disabled: () => false, pressed: (t) => !t.active },
      run: run('select'),
    },
  ]

  describe('action registry', () => {
    it('looks actions up by ID and by surface (+12 cases)', () => {
      // looks actions up by ID and by surface
      {
        expect(findAction(DEFINITIONS, 'move')?.label).toBe('Move')
        expect(findAction(DEFINITIONS, 'missing')).toBeUndefined()
        expect(actionsOn(DEFINITIONS, 'context').map((d) => d.id)).toEqual(['move', 'align'])
        expect(actionsOn(DEFINITIONS, 'context-view').map((d) => d.id)).toEqual(['count'])
        expect(actionsOn(DEFINITIONS, 'menu').map((d) => d.id)).toEqual([
          'open',
          'count',
          'move',
          'align',
        ])
      }
      // binds one handler per action to the runtime
      {
        const runtime = { calls: [] as string[] }
        const handlers = actionHandlers(DEFINITIONS, runtime)
        expect(Object.keys(handlers)).toEqual(['open', 'count', 'move', 'align', 'select'])
        handlers.select()
        handlers.move()
        expect(runtime.calls).toEqual(['select', 'move'])
      }
      // resolves the menu list in order with state-dependent label, check and availability
      {
        const handlers = Object.fromEntries(DEFINITIONS.map((d) => [d.id, vi.fn()]))
        const actions = resolveActions(DEFINITIONS, { ready: false, count: 2 }, handlers, 'Edit')
        expect(actions.map((a) => a.id)).toEqual(['open', 'count', 'move', 'align'])
        const byId = Object.fromEntries(actions.map((a) => [a.id, a]))
        // Absent fields stay absent: a checkbox item is exactly one with `checked`.
        expect(byId.open).toEqual({
          id: 'open',
          menu: 'File',
          label: 'Open',
          run: handlers.open,
          surfaces: ['menu'],
        })
        expect(byId.count).toMatchObject({ label: 'Count (2)', checked: true, separator: true })
        expect(byId.move).toMatchObject({ disabled: true, shortcut: 'MV' })
        // The first key shown, printed for the platform.
        const zoom: Definition = {
          id: 'zoom',
          menu: 'View',
          label: 'Zoom',
          bindings: [{ mod: true, shift: true, key: 'z' }, { chord: 'zz' }],
          surfaces: ['menu'],
          run: run('zoom'),
        }
        expect(
          resolveActions([zoom], { ready: true, count: 0 }, {}, 'Edit', 'mac')[0].shortcut,
        ).toBe('⇧⌘Z')
        expect(
          resolveActions([zoom], { ready: true, count: 0 }, {}, 'Edit', 'other')[0].shortcut,
        ).toBe('Ctrl+Shift+Z')
        expect('checked' in byId.move).toBe(false)
        const ready = resolveActions(DEFINITIONS, { ready: true, count: 0 }, handlers, 'Edit')
        expect(ready.find((a) => a.id === 'move')?.disabled).toBe(false)
        expect(ready.find((a) => a.id === 'count')?.checked).toBe(false)
      }
      // gives a disabled action its reason, and only a disabled one
      {
        const definitions: typeof DEFINITIONS = [
          {
            ...DEFINITIONS.find((d) => d.id === 'move')!,
            disabledReason: (s) => (s.count ? null : 'Nothing to move'),
          },
        ]
        const handlers = { move: vi.fn() }
        expect(
          resolveActions(definitions, { ready: false, count: 0 }, handlers, 'Edit')[0],
        ).toMatchObject({
          disabled: true,
          disabledReason: 'Nothing to move',
        })
        // A null reason, or an enabled action: no field.
        expect(
          'disabledReason' in
            resolveActions(definitions, { ready: false, count: 1 }, handlers, 'Edit')[0],
        ).toBe(false)
        expect(
          'disabledReason' in
            resolveActions(definitions, { ready: true, count: 0 }, handlers, 'Edit')[0],
        ).toBe(false)
      }
      // takes the app’s own menu names and lists an action without a menu in the fallback
      {
        const definitions: ActionDefinition<
          State,
          Runtime,
          never,
          unknown,
          'Document' | 'Markup'
        >[] = [
          { id: 'open', menu: 'Document', label: 'Open', surfaces: ['menu'], run: run('open') },
          { id: 'pen', label: 'Pen', surfaces: ['menu'], run: run('pen') },
        ]
        const handlers = { open: vi.fn(), pen: vi.fn() }
        const actions = resolveActions(definitions, { ready: true, count: 0 }, handlers, 'Markup')
        expect(actions.map((a) => [a.id, a.menu])).toEqual([
          ['open', 'Document'],
          ['pen', 'Markup'],
        ])
      }
      // resolves toolbar buttons by group order with their own availability
      {
        const handlers = Object.fromEntries(DEFINITIONS.map((d) => [d.id, vi.fn()]))
        const items = resolveToolbar(DEFINITIONS, { busy: true, active: 'move' }, handlers, 'mac')
        expect(items.map((item) => [item.id, item.group])).toEqual([
          ['select', 'draw'],
          ['align', 'modify'],
          ['move', 'transform'],
        ])
        const move = items.find((item) => item.id === 'move')!
        expect(move).toEqual({
          id: 'move',
          group: 'transform',
          label: 'Move',
          text: 'Move',
          shortcut: 'MV',
          keyShortcuts: 'MV',
          icon: 'move-icon',
          pressed: true,
          disabled: true,
          run: handlers.move,
        })
        expect(items.find((item) => item.id === 'select')).toMatchObject({
          shortcut: 'V',
          pressed: false,
        })
        expect(actionShortcutOf(DEFINITIONS, 'align')).toBe('AL')
        expect(actionShortcutOf(DEFINITIONS, 'open')).toBeUndefined()
      }
      // lets a toolbar slot rename the button and add a title; prints a ⌘ binding; a plain button
      {
        const definitions: Definition[] = [
          {
            id: 'zoom-in',
            menu: 'View',
            label: 'Zoom In',
            bindings: [{ mod: true, key: '=' }],
            surfaces: ['menu'],
            toolbar: {
              group: 'camera',
              label: 'Zoom in',
              title: 'Zoom the camera in',
              disabled: (t) => t.busy,
            },
            run: run('zoom-in'),
          },
          {
            id: 'dynamic',
            label: (s) => `Count ${s.count}`,
            surfaces: [],
            toolbar: { group: 'g', label: 'Count', disabled: () => false },
            run: run('dynamic'),
          },
        ]
        const [zoom, dynamic] = resolveToolbar(
          definitions,
          { busy: false, active: null },
          {},
          'mac',
        )
        expect(zoom).toEqual({
          id: 'zoom-in',
          group: 'camera',
          label: 'Zoom in',
          title: 'Zoom the camera in',
          shortcut: '⌘=',
          keyShortcuts: 'Meta+=',
          disabled: false,
          run: undefined,
        })
        expect('pressed' in zoom).toBe(false)
        expect(dynamic.label).toBe('Count')
        expect(registryProblems(definitions)).toEqual([])
      }
      // passes a slot menu through and lists one button per menu, group by group
      {
        const slot = (id: string, group: string, order: number, menu?: string): Definition => ({
          id,
          label: id,
          surfaces: [],
          toolbar: { group, order, ...(menu ? { menu } : {}), disabled: () => false },
          run: run(id),
        })
        const definitions = [
          slot('dimension', 'annotate', 1, 'annotate'),
          slot('move', 'transform', 1),
          slot('text', 'annotate', 2, 'annotate'),
          slot('mirror-draw', 'transform', 3, 'mirror'),
          slot('mirror', 'transform', 2, 'mirror'),
          slot('align', 'modify', 1),
        ]
        const items = resolveToolbar(definitions, { busy: false, active: null }, {})
        expect(items.map((item) => [item.id, item.menu])).toEqual([
          ['dimension', 'annotate'],
          ['move', undefined],
          ['align', undefined],
          ['text', 'annotate'],
          ['mirror', 'mirror'],
          ['mirror-draw', 'mirror'],
        ])
        // Absent stays absent, as the other optional fields.
        expect('menu' in items.find((item) => item.id === 'move')!).toBe(false)
        // The groups in the order asked for; of each menu the first item by `order`.
        expect(
          toolbarButtons(items, ['transform', 'modify', 'annotate']).map((item) => item.id),
        ).toEqual(['move', 'mirror', 'align', 'dimension'])
        expect(toolbarButtons(items, ['annotate', 'missing']).map((item) => item.id)).toEqual([
          'dimension',
        ])
        expect(registryProblems(definitions)).toEqual([])
      }
      // lists a group as buttons and menus, a menu at the place of its first item
      {
        const item = (id: string, group: string, menu?: string) => ({
          id,
          group,
          ...(menu ? { menu } : {}),
          label: id,
          disabled: false,
          run: () => {},
        })
        const items = [
          item('move', 'transform'),
          item('dimension', 'annotate', 'annotate'),
          item('mirror', 'transform', 'mirror'),
          item('array', 'transform', 'array'),
          item('rotate', 'transform'),
          item('mirror-draw', 'transform', 'mirror'),
          item('text', 'annotate', 'annotate'),
        ]
        const shape = (group: string) =>
          toolbarEntries(items, group).map((entry) =>
            entry.kind === 'menu'
              ? { menu: entry.menu, items: entry.items.map(({ id }) => id) }
              : entry.item.id,
          )
        // A menu of one item (`array`) is a plain button.
        expect(shape('transform')).toEqual([
          'move',
          { menu: 'mirror', items: ['mirror', 'mirror-draw'] },
          'array',
          'rotate',
        ])
        expect(shape('annotate')).toEqual([{ menu: 'annotate', items: ['dimension', 'text'] }])
        expect(shape('missing')).toEqual([])
        // The entries hold the items themselves, not copies.
        const [move] = toolbarEntries(items, 'transform')
        expect(move.kind === 'item' && move.item).toBe(items[0])
      }
      // matches a chord before a single key and knows which letters complete a chord
      {
        expect(canvasKeyAction(DEFINITIONS, 'mv', 'v')?.id).toBe('move')
        expect(canvasKeyAction(DEFINITIONS, 'xv', 'v')?.id).toBe('select')
        expect(canvasKeyAction(DEFINITIONS, 'v', 'v')?.id).toBe('select')
        expect(canvasKeyAction(DEFINITIONS, 'am', 'm')).toBeUndefined()
        expect(completesChord(DEFINITIONS, 'a', 'l')).toBe(true)
        expect(completesChord(DEFINITIONS, 'd', 'i')).toBe(false)
      }
      // knows which letters start a chord
      {
        expect(startsChord(DEFINITIONS, 'm')).toBe(true)
        expect(startsChord(DEFINITIONS, 'a')).toBe(true)
        expect(startsChord(DEFINITIONS, 'v')).toBe(false)
        expect(startsChord(DEFINITIONS, 'l')).toBe(false)
      }
      // lays out help rows: fixed rows, placed actions, then the remaining actions in order
      {
        expect(
          shortcutHelpRows(DEFINITIONS, [
            { keys: 'Esc', text: 'Cancel' },
            { action: 'align' },
            { actions: 'remaining' },
            { action: 'open' },
          ]),
        ).toEqual([
          { keys: 'Esc', text: 'Cancel' },
          { keys: 'AL', text: 'Align things' },
          { keys: 'MV', text: 'Move things' },
        ])
      }
      // reports inconsistent registries
      {
        expect(registryProblems(DEFINITIONS)).toEqual([])
        const bad: Definition[] = [
          ...DEFINITIONS,
          { id: 'move', label: 'Again', surfaces: ['menu'], run: run('x') },
          {
            id: 'chord',
            menu: 'Edit',
            label: 'C',
            bindings: [{ chord: 'MV1' }],
            surfaces: [],
            run: run('x'),
          },
          {
            id: 'same',
            menu: 'Edit',
            label: 'S',
            bindings: [{ chord: 'al' }],
            surfaces: [],
            run: run('x'),
          },
          {
            id: 'key',
            menu: 'Edit',
            label: 'K',
            bindings: [{ key: 'm' }],
            surfaces: [],
            run: run('x'),
          },
          // A reserved key (KB6) is its owner command's only.
          {
            id: 'redo-like',
            label: 'R',
            bindings: [{ mod: true, key: 'z' }],
            surfaces: [],
            run: run('x'),
          },
          {
            id: 'own-undo',
            label: 'U',
            command: 'undo',
            bindings: [{ mod: true, key: 'z' }],
            surfaces: [],
            run: run('x'),
          },
          { id: 'shows', label: 'S', keysOf: 'nothing', surfaces: [], run: run('x') },
          // A bar key repeats within its group only: R of the sketch bar and R of the switches differ.
          { id: 'bar-a', label: 'A', barKey: 'r', surfaces: [], run: run('x') },
          { id: 'bar-b', label: 'B', barKey: 'r', surfaces: [], run: run('x') },
          {
            id: 'sw-a',
            label: 'A',
            barKey: 'r',
            barKeyGroup: 'switch',
            surfaces: [],
            run: run('x'),
          },
          {
            id: 'sw-b',
            label: 'B',
            barKey: 'r',
            barKeyGroup: 'switch',
            surfaces: [],
            run: run('x'),
          },
          {
            id: 'tool',
            label: () => 'Dynamic',
            surfaces: [],
            toolbar: { group: 'g', disabled: () => false, pressed: () => false },
            run: run('x'),
          },
          {
            id: 'first',
            label: 'First',
            surfaces: [],
            toolbar: { group: 'g', menu: 'shared', disabled: () => false },
            run: run('x'),
          },
          {
            id: 'second',
            label: 'Second',
            surfaces: [],
            toolbar: { group: 'h', menu: 'shared', disabled: () => false },
            run: run('x'),
          },
        ]
        expect(registryProblems(bad, 'builder')).toEqual([
          'chord: chord must be two lowercase letters or digits',
          'builder: chord al is used by align and same',
          'redo-like: mod+z is reserved for Undo',
          'builder: mod+z is used by redo-like and own-undo',
          'id move is used by move and move',
          'move: menu actions need a menu',
          'shows: keysOf nothing is no action of the list',
          'bar key r is used by bar-a and bar-b',
          'switch bar key r is used by sw-a and sw-b',
          'tool: toolbar actions need a fixed label',
          'second: toolbar menu shared is in groups g and h',
        ])
      }
    })
  })
})
