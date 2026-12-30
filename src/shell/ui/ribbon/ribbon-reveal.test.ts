import { describe, expect, it, vi } from 'vitest'
import type { RibbonTabModel } from '../../actions/ribbon-places'
import { RibbonPreferenceStore } from '../../../ui/ribbon-preference'
import type { LentRibbon } from './contracts'
import {
  type OutlineScheduler,
  outlineRibbonTarget,
  RIBBON_REVEAL_CLASSES,
  RIBBON_REVEAL_MS,
  RibbonRevealStore,
  requestRibbonReveal,
  ribbonRevealSelectors,
  ribbonSearch,
  searchPlace,
  searchPlaceKeywords,
} from './ribbon-reveal'

const row = (id: string, button: boolean) => ({ id, label: id, disabled: false, button, run() {} })

const MODEL: RibbonTabModel<unknown>[] = [
  {
    id: 'view',
    label: 'View',
    contextual: false,
    groups: [
      {
        id: 'graphics',
        label: 'Graphics',
        buttons: [],
        list: [
          { rows: [row('visibility-graphics', true), row('detail-coarse', false)] },
          { title: 'Show', rows: [row('show-grid', false)] },
        ],
      },
    ],
  },
  {
    id: 'modify-wall',
    label: 'Modify | Wall',
    contextual: true,
    groups: [{ id: 'wall', label: 'Wall', buttons: [], list: [{ rows: [row('flip', true)] }] }],
  },
]

describe('searchPlace (M9)', () => {
  it('names a button by Tab › Group', () => {
    expect(searchPlace(MODEL, 'visibility-graphics')).toEqual({
      path: 'View › Graphics',
      target: {
        kind: 'ribbon',
        tab: 'view',
        group: 'graphics',
        listOnly: false,
        contextual: false,
      },
    })
  })

  it('marks a list-only row and its section', () => {
    expect(searchPlace(MODEL, 'show-grid')).toMatchObject({
      path: 'View › Graphics',
      target: { listOnly: true, section: 'Show' },
    })
    expect(searchPlace(MODEL, 'detail-coarse')?.target).toMatchObject({ listOnly: true })
  })

  it('marks a contextual tab', () => {
    expect(searchPlace(MODEL, 'flip')).toMatchObject({
      path: 'Modify | Wall › Wall',
      target: { contextual: true },
    })
  })

  it('names File, Settings and Help for entries outside the tabs', () => {
    expect(searchPlace(MODEL, 'export-pdf', 'file')).toEqual({
      path: 'File',
      target: { kind: 'home', home: 'file' },
    })
    expect(searchPlace(MODEL, 'settings', 'settings')?.path).toBe('Settings')
    expect(searchPlace(MODEL, 'shortcuts', 'help')?.path).toBe('Help')
  })

  it('has no place for an action that is not placed', () => {
    expect(searchPlace(MODEL, 'nowhere')).toBeUndefined()
  })
})

describe('ribbonSearch', () => {
  const ribbon: LentRibbon = {
    app: 'design',
    tabs: [
      {
        id: 'view',
        label: 'View',
        groups: [{ id: 'graphics', label: 'Graphics' }],
        contextual: false,
      },
    ],
    actions: {
      toolbar: [],
      menu: [
        {
          id: 'vv',
          label: 'Visibility/Graphics',
          menu: 'View',
          disabled: false,
          ribbon: { tab: 'view', group: 'graphics' },
          run() {},
        },
        { id: 'export', label: 'Export', menu: 'File', disabled: false, home: 'file', run() {} },
        { id: 'loose', label: 'Loose', menu: 'Edit', disabled: false, run() {} },
      ],
    } as unknown as LentRibbon['actions'],
  }

  it('reads places from the lent ribbon, homes included', () => {
    const search = ribbonSearch(ribbon, 'desktop')!
    expect(search.placeOf('vv')?.path).toBe('View › Graphics')
    expect(search.placeOf('export')?.path).toBe('File')
    expect(search.placeOf('loose')).toBeUndefined()
    expect(search.reveal('loose')).toBe(false)
  })

  it('is absent without a ribbon', () => {
    expect(ribbonSearch(undefined, 'desktop')).toBeUndefined()
  })

  it("gives the ⌘K palette a place's words as search keywords", () => {
    const search = ribbonSearch(ribbon, 'desktop')!
    expect(searchPlaceKeywords(search.placeOf('vv'))).toEqual(['View', 'Graphics'])
    expect(searchPlaceKeywords(search.placeOf('export'))).toEqual(['File'])
    expect(searchPlaceKeywords(search.placeOf('loose'))).toEqual([])
  })

  it('names no place on the desktop for a touch-only command', () => {
    const level = { id: 'level', label: 'Level', disabled: false, run() {} }
    const touch: LentRibbon = {
      ...ribbon,
      actions: {
        toolbar: [{ ...level, tab: 'view', group: 'graphics', touchOnly: true }],
        menu: [{ ...level, surfaces: ['menu'], menu: 'View' }],
      },
    }
    expect(ribbonSearch(touch, 'desktop')!.placeOf('level')).toBeUndefined()
    expect(ribbonSearch(touch, 'phone')!.placeOf('level')).toBeDefined()
  })
})

const memoryPreferences = () => {
  const values = new Map<string, string>()
  return new RibbonPreferenceStore(
    { getItem: (k) => values.get(k) ?? null, setItem: (k, v) => void values.set(k, v) },
    () => {},
  )
}

describe('requestRibbonReveal', () => {
  const target = {
    kind: 'ribbon',
    tab: 'view',
    group: 'graphics',
    listOnly: true,
    contextual: false,
  } as const

  it('expands the ribbon, opens the tab and clears the request after 2 s', () => {
    const store = new RibbonRevealStore()
    const preferences = memoryPreferences()
    preferences.setCollapsed(true)
    const timers: (() => void)[] = []
    const timeout = vi.fn((run: () => void, ms: number) => {
      expect(ms).toBe(RIBBON_REVEAL_MS)
      timers.push(run)
    })
    const listener = vi.fn()
    store.subscribe(listener)
    const request = requestRibbonReveal('design', 'show-grid', target, {
      store,
      preferences,
      outline: null,
      timeout,
    })
    expect(preferences.getValue()).toMatchObject({
      collapsed: false,
      apps: { design: { tab: 'view' } },
    })
    expect(store.current()).toEqual({ app: 'design', actionId: 'show-grid', target, serial: 1 })
    expect(request.serial).toBe(1)
    expect(listener).toHaveBeenCalledTimes(1)
    timers[0]!()
    expect(store.current()).toBeNull()
  })

  it('never saves a contextual tab', () => {
    const preferences = memoryPreferences()
    requestRibbonReveal(
      'design',
      'flip',
      { ...target, tab: 'modify-wall', contextual: true },
      { store: new RibbonRevealStore(), preferences, outline: null, timeout: () => {} },
    )
    expect(preferences.getValue()).toEqual({ collapsed: false, apps: {} })
  })

  it('leaves a later request when an earlier one times out', () => {
    const store = new RibbonRevealStore()
    const timers: (() => void)[] = []
    const options = {
      store,
      preferences: memoryPreferences(),
      outline: null,
      timeout: (run: () => void) => void timers.push(run),
    }
    requestRibbonReveal('pdf', 'a', target, options)
    requestRibbonReveal('pdf', 'b', target, options)
    timers[0]!()
    expect(store.current()?.actionId).toBe('b')
  })

  it('does not touch the ribbon state for File or the settings tile', () => {
    const preferences = memoryPreferences()
    requestRibbonReveal(
      'estimate',
      'export',
      { kind: 'home', home: 'file' },
      { store: new RibbonRevealStore(), preferences, outline: null, timeout: () => {} },
    )
    expect(preferences.getValue().apps.estimate).toBeUndefined()
  })
})

describe('outlineRibbonTarget', () => {
  it('tries the action, then its group, then its tab; Help is the settings tile', () => {
    expect(
      ribbonRevealSelectors({
        actionId: 'a"b',
        target: { kind: 'ribbon', tab: 'view', group: 'g', listOnly: false, contextual: false },
      }),
    ).toEqual([
      '[data-ribbon-action="a\\"b"]',
      '[data-ribbon-group="g"]',
      '[data-ribbon-tab="view"]',
    ])
    expect(
      ribbonRevealSelectors({ actionId: 'x', target: { kind: 'home', home: 'help' } }),
    ).toEqual(['[data-ribbon-home="settings"]'])
  })

  it('waits for the element, outlines it for 2 s, then takes the outline off', () => {
    const attributes = new Set<string>()
    const classes = new Set<string>()
    const element = {
      getClientRects: () => [{}],
      setAttribute: (name: string) => void attributes.add(name),
      removeAttribute: (name: string) => void attributes.delete(name),
      classList: {
        add: (...names: string[]) => names.forEach((n) => classes.add(n)),
        remove: (...names: string[]) => names.forEach((n) => classes.delete(n)),
      },
    }
    let drawn = false
    const root = {
      querySelectorAll: (selector: string) =>
        drawn && selector === '[data-ribbon-action="vv"]' ? [element] : [],
    } as unknown as ParentNode
    const frames: (() => void)[] = []
    const timers: { run: () => void; ms: number }[] = []
    const schedule: OutlineScheduler = {
      frame: (run) => frames.push(run),
      cancelFrame: () => {},
      timeout: (run, ms) => {
        timers.push({ run, ms })
        return 0 as unknown as ReturnType<typeof setTimeout>
      },
      clearTimeout: () => {},
    }
    outlineRibbonTarget(
      {
        actionId: 'vv',
        target: { kind: 'ribbon', tab: 'view', group: 'g', listOnly: false, contextual: false },
      },
      root,
      schedule,
    )
    frames.shift()!()
    expect(classes.size).toBe(0)
    drawn = true
    frames.shift()!()
    expect(attributes.has('data-ribbon-revealed')).toBe(true)
    expect([...classes]).toEqual(RIBBON_REVEAL_CLASSES)
    expect(timers[0]!.ms).toBe(RIBBON_REVEAL_MS)
    timers[0]!.run()
    expect(attributes.size).toBe(0)
    expect(classes.size).toBe(0)
  })
})
