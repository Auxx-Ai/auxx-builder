import { describe, expect, it } from 'vitest'
import type { RibbonButtonEntry, RibbonTabModel, ShownRibbonTab } from '../../actions/ribbon-places'
import { ribbonModel } from '../../actions/ribbon-places'
import type { ToolbarItem } from '../../actions/registry'
import {
  chooseRibbonTab,
  hasRunningTool,
  INITIAL_RIBBON_TAB_STATE,
  nextRibbonTabState,
  ribbonAutoCollapsed,
  ribbonBodyHeightPx,
  ribbonGroupButtonsHeightPx,
  ribbonButtonIconPx,
  ribbonColumns,
  ribbonGroupLayout,
  ribbonSizing,
  tabsWithPressedButton,
} from './ribbon-layout'
import { Pencil, Square } from 'lucide-react'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { TooltipProvider } from '../../../ui/components/tooltip'
import { RibbonPreferenceStore } from '../../../ui/ribbon-preference'
import type { LentRibbon } from './contracts'
import { Ribbon } from './ribbon'
import { splitMenuRuns } from './ribbon-button'
import { RIBBON_OPTIONS_LABEL } from './ribbon-options-menu'

const item = (id: string, extra: Partial<ToolbarItem> = {}): ToolbarItem => ({
  id,
  group: 'g',
  label: id,
  disabled: false,
  run: () => {},
  ...extra,
})

const large = (id: string): RibbonButtonEntry => ({ kind: 'item', item: item(id), size: 'large' })
const small = (id: string): RibbonButtonEntry => ({ kind: 'item', item: item(id), size: 'small' })

const ids = (columns: ReturnType<typeof ribbonColumns>) =>
  columns.map((column) =>
    column.kind === 'large'
      ? (column.entry as { item: ToolbarItem }).item.id
      : column.entries.map((entry) => (entry as { item: ToolbarItem }).item.id),
  )

describe('ribbonColumns (R5)', () => {
  it('gives each large button a column and stacks small ones three high', () => {
    const buttons = [large('a'), small('b'), small('c'), small('d'), small('e'), large('f')]
    expect(ids(ribbonColumns(buttons, 'dense'))).toEqual(['a', ['b', 'c', 'd'], ['e'], 'f'])
  })

  it('starts a new stack after a large button', () => {
    const buttons = [small('a'), large('b'), small('c')]
    expect(ids(ribbonColumns(buttons, 'large'))).toEqual([['a'], 'b', ['c']])
  })

  it('stacks every button in the small modes', () => {
    const buttons = [large('a'), large('b'), small('c'), large('d')]
    for (const mode of ['small', 'text', 'icons'] as const)
      expect(ids(ribbonColumns(buttons, mode))).toEqual([['a', 'b', 'c'], ['d']])
  })
})

describe('ribbonSizing (R12, R14, R18)', () => {
  it('makes Automatic dense, then small, then icons as the window narrows', () => {
    expect(ribbonSizing('auto', 1600).mode).toBe('dense')
    expect(ribbonSizing('auto', 1099).mode).toBe('small')
    expect(ribbonSizing('auto', 799).mode).toBe('icons')
  })

  it('holds the other values at every width', () => {
    expect(ribbonSizing('large', 900)).toEqual({ mode: 'large', fold: true, largeRow: true })
    expect(ribbonSizing('icons-text', 900)).toEqual({ mode: 'dense', fold: false, largeRow: false })
    expect(ribbonSizing('text', 1600).mode).toBe('text')
    expect(ribbonSizing('icons', 1600).mode).toBe('icons')
  })

  it('keeps the embed small whatever the setting', () => {
    expect(ribbonSizing('large', 1600, true).mode).toBe('small')
    expect(ribbonAutoCollapsed(500, true)).toBe(false)
    expect(ribbonAutoCollapsed(799)).toBe(true)
    expect(ribbonAutoCollapsed(800)).toBe(false)
  })
})

describe('ribbonGroupLayout (R19)', () => {
  it('stacks before folding by priority, then spends spare width on larger faces', () => {
    const groups = [
      { full: 180, compact: 120, menu: 30 },
      { full: 180, compact: 190, menu: 40, priority: -1 },
      { full: 140, compact: 80, menu: 55 },
    ]
    expect(ribbonGroupLayout(groups, 500)).toEqual(['full', 'full', 'full'])
    expect(ribbonGroupLayout(groups, 440)).toEqual(['full', 'full', 'compact'])
    expect(ribbonGroupLayout(groups, 380)).toEqual(['compact', 'full', 'compact'])
    expect(ribbonGroupLayout(groups, 370)).toEqual(['full', 'menu', 'full'])
    expect(ribbonGroupLayout(groups, 100)).toEqual(['compact', 'menu', 'menu'])
  })
  it('preserves the first group, skips wider alternatives and reopens affordable groups', () => {
    const groups = [
      { full: 100, menu: 40 },
      { full: 200, menu: 50 },
      { full: 60, menu: 70 },
      { full: 80, menu: 60 },
    ]
    expect(ribbonGroupLayout(groups, 350)).toEqual(['full', 'menu', 'full', 'full'])
    expect(ribbonGroupLayout(groups, 100)).toEqual(['full', 'menu', 'full', 'menu'])
    expect(ribbonGroupLayout([], 100)).toEqual([])
  })
})

const tab = (id: string, contextual = false): ShownRibbonTab => ({
  id,
  label: id,
  groups: [],
  contextual,
})

describe('nextRibbonTabState (R10)', () => {
  const app = [tab('build'), tab('modify'), tab('view')]

  it('opens the saved tab, else the first app tab', () => {
    expect(nextRibbonTabState(INITIAL_RIBBON_TAB_STATE, app, 'view').active).toBe('view')
    expect(nextRibbonTabState(INITIAL_RIBBON_TAB_STATE, app, 'gone').active).toBe('build')
    expect(nextRibbonTabState(INITIAL_RIBBON_TAB_STATE, app, undefined).active).toBe('build')
    // A tab marked `opensFirst` wherever it stands, yet after the saved one.
    const marked = [tab('modify'), { ...tab('build'), opensFirst: true }, tab('view')]
    expect(nextRibbonTabState(INITIAL_RIBBON_TAB_STATE, marked, undefined).active).toBe('build')
    expect(nextRibbonTabState(INITIAL_RIBBON_TAB_STATE, marked, 'view').active).toBe('view')
  })

  it('opens a contextual tab when it appears and returns to the tab before when it goes', () => {
    let state = nextRibbonTabState(INITIAL_RIBBON_TAB_STATE, app, undefined)
    state = chooseRibbonTab(state, 'view')
    state = nextRibbonTabState(state, [...app, tab('wall', true)], undefined)
    expect(state).toMatchObject({ active: 'wall', beforeContextual: 'view' })
    state = nextRibbonTabState(state, app, 'build')
    expect(state.active).toBe('view')
    expect(state.beforeContextual).toBeUndefined()
  })

  it('returns to a contextual tab another opened over (Edit sketch over Family editor)', () => {
    let state = nextRibbonTabState(INITIAL_RIBBON_TAB_STATE, app, undefined)
    state = chooseRibbonTab(state, 'view')
    const family = [...app, tab('family-editor', true)]
    state = nextRibbonTabState(state, family, undefined)
    state = nextRibbonTabState(state, [...family, tab('edit-sketch', true)], undefined)
    expect(state).toMatchObject({ active: 'edit-sketch', beforeNested: 'family-editor' })
    state = nextRibbonTabState(state, family, 'build')
    expect(state.active).toBe('family-editor')
    expect(state.beforeNested).toBeUndefined()
    // The app tab open before the family editor still comes back after it.
    state = nextRibbonTabState(state, app, 'build')
    expect(state.active).toBe('view')
  })

  it('keeps the tab the person chose while the contextual tab was shown', () => {
    let state = nextRibbonTabState(INITIAL_RIBBON_TAB_STATE, app, undefined)
    state = nextRibbonTabState(state, [...app, tab('wall', true)], undefined)
    state = chooseRibbonTab(state, 'modify')
    expect(state.beforeContextual).toBeUndefined()
    state = nextRibbonTabState(state, app, undefined)
    expect(state.active).toBe('modify')
  })

  it('does not reopen a contextual tab that stays shown', () => {
    let state = nextRibbonTabState(INITIAL_RIBBON_TAB_STATE, [...app, tab('wall', true)], undefined)
    expect(state.active).toBe('wall')
    state = chooseRibbonTab(state, 'build')
    const again = nextRibbonTabState(state, [...app, tab('wall', true)], undefined)
    expect(again).toBe(state)
  })

  it('opens the newest of several contextual tabs and keeps the app tab to return to', () => {
    let state = nextRibbonTabState(INITIAL_RIBBON_TAB_STATE, app, 'modify')
    state = nextRibbonTabState(state, [...app, tab('wall', true)], 'modify')
    state = nextRibbonTabState(state, [...app, tab('wall', true), tab('sketch', true)], 'modify')
    expect(state).toMatchObject({ active: 'sketch', beforeContextual: 'modify' })
  })

  it('returns the same object when nothing changes', () => {
    const state = nextRibbonTabState(INITIAL_RIBBON_TAB_STATE, app, undefined)
    expect(nextRibbonTabState(state, app, undefined)).toBe(state)
  })
})

describe('tabsWithPressedButton', () => {
  const model = (pressed: string): RibbonTabModel[] =>
    ['build', 'modify'].map((id) => ({
      id,
      label: id,
      contextual: false,
      groups: [
        {
          id: 'g',
          label: 'G',
          list: [],
          buttons: [
            {
              kind: 'item',
              item: item(`${id}-tool`, { pressed: id === pressed }),
              size: 'large',
            },
          ],
        },
      ],
    }))

  it('marks another tab holding a pressed button, not the open one', () => {
    expect([...tabsWithPressedButton(model('modify'), 'build')]).toEqual(['modify'])
    expect([...tabsWithPressedButton(model('modify'), 'modify')]).toEqual([])
  })

  it('protects a pressed toolbar copy from folding without adding a tab dot', () => {
    const tabs = ribbonModel(
      { toolbar: [item('copy-move', { tab: 'edit', pressed: true })], menu: [] },
      {
        tabs: [
          { id: 'edit', label: 'Edit', contextual: true, groups: [{ id: 'g', label: 'Edit' }] },
        ],
      },
    )
    expect(hasRunningTool(tabs[0].groups[0])).toBe(true)
    expect(tabsWithPressedButton(tabs, 'build').size).toBe(0)
  })

  it('does not mark a tab for a toggle that is on (its list row has a check)', () => {
    const tabs = model('modify')
    const group = tabs[1]!.groups[0]!
    const withToggle = [
      {
        ...tabs[1]!,
        groups: [
          {
            ...group,
            list: [
              {
                rows: [
                  {
                    id: 'modify-tool',
                    label: 'Toggle',
                    checked: true,
                    disabled: false,
                    run: () => {},
                  },
                ],
              },
            ],
          },
        ],
      },
    ] as unknown as RibbonTabModel[]
    expect(hasRunningTool(withToggle[0].groups[0])).toBe(false)
    expect([...tabsWithPressedButton(withToggle, 'build')]).toEqual([])
  })
})

describe('ribbonBodyHeightPx (R18, colour-icons.md CI11)', () => {
  // A large button's face (`ribbonButtonClass`, `ButtonFace`) and the group's name under it
  // (`GroupName`), in px: the row's top padding, the button's padding and icon-to-label gap, a
  // two-line label of 13 px lines, and the name.
  const column = (mode: 'large' | 'dense') =>
    mode === 'large'
      ? 4 + 6 + ribbonButtonIconPx('large', false) + 4 + 2 * 13 + 4 + 16
      : 2 + 4 + ribbonButtonIconPx('dense', false) + 2 + 2 * 13 + 2 + 14

  it('holds a button with a two-line label above the group name in each row', () => {
    expect(column('large')).toBeLessThanOrEqual(ribbonBodyHeightPx('large'))
    expect(column('dense')).toBeLessThanOrEqual(ribbonBodyHeightPx('dense'))
  })

  it("fits a large button and a split button in the group's button area", () => {
    // `ribbonButtonClass` large: 6 px top, 4 px gap, 4 px bottom; a split button's main part has
    // no bottom padding, a one-line label (14 px) and the 14 px chevron under it.
    const icon = ribbonButtonIconPx('large', false)
    const tall = 6 + icon + 4 + 2 * 13 + 4
    const split = 6 + icon + 4 + 14 + 14
    expect(tall).toBeLessThanOrEqual(ribbonGroupButtonsHeightPx('large'))
    expect(split).toBeLessThanOrEqual(ribbonGroupButtonsHeightPx('large'))
    // The name strip keeps its pre-CI11 room (84 px row, 62 px buttons).
    expect(ribbonBodyHeightPx('large') - ribbonGroupButtonsHeightPx('large')).toBe(84 - 62)
    expect(ribbonGroupButtonsHeightPx('dense')).toBe(54)
  })

  it('makes the large row taller than the dense one by at least the larger icon', () => {
    const grow = ribbonButtonIconPx('large', false) - ribbonButtonIconPx('dense', false)
    expect(ribbonBodyHeightPx('large') - ribbonBodyHeightPx('dense')).toBeGreaterThanOrEqual(grow)
    // The small modes keep the dense row.
    for (const mode of ['small', 'text', 'icons'] as const)
      expect(ribbonBodyHeightPx(mode)).toBe(ribbonBodyHeightPx('dense'))
  })
})

describe('ribbon', () => {
  describe('splitMenuRuns', () => {
    const row = (id: string, menuRow?: ToolbarItem['menuRow']) => ({ id, menuRow })
    it('gathers radio rows next to each other, every other row alone', () => {
      const runs = splitMenuRuns([
        row('a'),
        row('b', { role: 'radio' }),
        row('c', { role: 'radio' }),
        row('d', { role: 'checkbox', separator: true }),
        row('e', { role: 'radio' }),
      ])
      expect(runs.map((run) => [run.radio, run.items.map((item) => item.id)])).toEqual([
        [false, ['a']],
        [true, ['b', 'c']],
        [false, ['d']],
        [true, ['e']],
      ])
    })
  })

  const memory = (initial: Record<string, string> = {}) => {
    const values = new Map(Object.entries(initial))
    return {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => void values.set(key, value),
    }
  }

  const item = (id: string, extra: Partial<ToolbarItem> = {}): ToolbarItem => ({
    id,
    tab: 'build',
    group: 'model',
    label: id,
    disabled: false,
    run: () => {},
    ...extra,
  })

  const lent = (contextual = false): LentRibbon => ({
    app: 'design',
    tabs: [
      { id: 'build', label: 'Build', groups: [{ id: 'model', label: 'Model' }], contextual: false },
      { id: 'view', label: 'View', groups: [{ id: 'show', label: 'Show' }], contextual: false },
      ...(contextual
        ? [
            {
              id: 'wall',
              label: 'Modify | Wall',
              groups: [{ id: 'edit', label: 'Edit' }],
              contextual,
            },
          ]
        : []),
    ],
    actions: {
      toolbar: [
        item('wall', { text: 'Wall', icon: Square, shortcut: 'WA', pressed: true }),
        item('beam', { text: 'Beam', size: 'small', disabled: true, disabledReason: 'No level' }),
        item('dims', { tab: 'view', group: 'show', size: 'small', pressed: false }),
        item('profile', { tab: 'wall', group: 'edit', text: 'Edit profile', icon: Pencil }),
      ],
      menu: [],
    },
  })

  const render = (ribbon: LentRibbon, store = new RibbonPreferenceStore(memory(), () => {})) =>
    renderToStaticMarkup(
      createElement(
        TooltipProvider,
        null,
        createElement(Ribbon, {
          ribbon,
          store,
          start: createElement('span', { id: 'file-slot' }),
          end: createElement('span', { id: 'crumb-slot' }),
        }),
      ),
    )

  describe('Ribbon', () => {
    it('draws the tabs, the open tab’s groups and buttons, and the slots (+8 cases)', () => {
      // draws the tabs, the open tab’s groups and buttons, and the slots
      {
        const html = render(lent())
        expect(html).toContain('data-ribbon-tab="build"')
        expect(html).toContain('data-ribbon-tab="view"')
        expect(html).toContain('data-ribbon-group="model"')
        expect(html).toContain('data-ribbon-button="wall"')
        expect(html).toContain('aria-pressed="true"')
        expect(html).toMatch(/data-ribbon-button="beam"[^>]*aria-disabled="true"/)
        expect(html).not.toContain('data-ribbon-button="dims"')
        expect(html).toContain('id="file-slot"')
        expect(html).toContain('id="crumb-slot"')
      }
      // opens a contextual tab that is shown
      {
        const html = render(lent(true))
        expect(html).toMatch(/data-ribbon-tab="wall"[^>]*data-contextual="true"/)
        expect(html).toContain('data-ribbon-button="profile"')
      }
      // draws a contextual tab’s body in amber with its own border, an ordinary one as before (CMT10, CMT12)
      {
        const body = (html: string) => html.match(/<div[^>]*role="tabpanel"[^>]*>/)?.[0] ?? ''
        const row = (html: string) => html.match(/<div[^>]*class="ribbon-tab-row[^"]*"/)?.[0] ?? ''
        const contextual = render(lent(true))
        expect(body(contextual)).toContain('ribbon-contextual')
        // Its colour icons draw Amber with signals.
        expect(body(contextual)).toMatch(/\bri-signals\b/)
        // The amber body draws the line under the tabs; the tab row draws none of its own.
        expect(row(contextual)).not.toMatch(/\bborder-b\b/)
        const plain = render(lent())
        expect(body(plain)).not.toContain('ribbon-contextual')
        expect(body(plain)).not.toMatch(/\bri-signals\b/)
        expect(row(plain)).toMatch(/\bborder-b\b/)
      }
      // opens the saved tab and shows only the tab row when collapsed
      {
        const store = new RibbonPreferenceStore(
          memory({
            'auxx-ribbon': JSON.stringify({ apps: { design: { tab: 'view', collapsed: true } } }),
          }),
          () => {},
        )
        const html = render(lent(), store)
        expect(html).toMatch(
          /data-ribbon-tab="view"[^>]*aria-selected="true"|aria-selected="true"[^>]*data-ribbon-tab="view"/,
        )
        expect(html).toContain('data-collapsed="true"')
        expect(html).not.toContain('role="tabpanel"')
      }
      // shows the skeleton while the app loads
      {
        const html = renderToStaticMarkup(
          createElement(
            TooltipProvider,
            null,
            createElement(Ribbon, { ribbon: undefined, loading: true }),
          ),
        )
        expect(html).toContain('data-ribbon-skeleton')
      }
      // draws the app’s panel toggles first and last on the tab row (R11)
      {
        const html = render({
          ...lent(),
          sidebarToggle: createElement('span', { id: 'left-toggle' }),
          inspectorToggle: createElement('span', { id: 'right-toggle' }),
        })
        const left = html.indexOf('id="left-toggle"')
        const right = html.indexOf('id="right-toggle"')
        expect(left).toBeGreaterThan(-1)
        expect(left).toBeLessThan(html.indexOf('id="file-slot"'))
        expect(right).toBeGreaterThan(html.indexOf('data-ribbon-collapse'))
      }
      // draws the chevron as the Ribbon options menu trigger, and none in the embed (RO1, RO2, R14)
      {
        const chevron = (html: string) => html.match(/<button[^>]*data-ribbon-collapse[^>]*>/)?.[0]
        const trigger = chevron(render(lent())) ?? ''
        expect(trigger).toContain('aria-haspopup="menu"')
        expect(trigger).toContain(`aria-label="${RIBBON_OPTIONS_LABEL}"`)
        const embed = renderToStaticMarkup(
          createElement(
            TooltipProvider,
            null,
            createElement(Ribbon, {
              ribbon: lent(),
              embed: true,
              store: new RibbonPreferenceStore(memory(), () => {}),
            }),
          ),
        )
        expect(chevron(embed)).toBeUndefined()
      }
      // shows a mode's own row only, its tab alone, even collapsed (Walk, the plan's Behaviour)
      {
        const store = new RibbonPreferenceStore(
          memory({ 'auxx-ribbon': JSON.stringify({ apps: { design: { collapsed: true } } }) }),
          () => {},
        )
        const html = render(
          {
            ...lent(),
            exclusiveRow: {
              id: 'walk',
              label: 'Walk',
              content: createElement('button', { id: 'exit-walk' }, 'Exit Walk'),
            },
          },
          store,
        )
        expect(html).toMatch(/data-ribbon-tab="walk"[^>]*data-contextual="true"/)
        expect(html).toMatch(/aria-selected="true"[^>]*data-ribbon-tab="walk"/)
        expect(html).not.toContain('data-ribbon-tab="build"')
        expect(html).not.toContain('data-ribbon-button="wall"')
        expect(html).toMatch(/role="tabpanel" aria-label="Walk"[^>]*data-ribbon-exclusive="walk"/)
        expect(html).toContain('id="exit-walk"')
      }
      // marks buttons for Search’s Reveal (M9)
      {
        expect(render(lent())).toContain('data-ribbon-action="wall"')
      }
    })
  })
})
