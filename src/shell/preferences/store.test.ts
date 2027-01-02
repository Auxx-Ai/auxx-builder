import { describe, expect, it } from 'vitest'
import {
  PREFERENCE_DEFINITIONS,
  PREFERENCE_IDS,
  PREFERENCE_PAGES,
  isLinkedPreference,
  preferenceDefinition,
  preferencesOfPage,
} from './registry'
import {
  createPreferenceStore,
  PREFERENCES_STORAGE_KEY,
  parseStoredPreferences,
  readStoredPreferences,
} from './store'
import {
  hasDeviceChanges,
  preferenceDifferences,
  preferenceRow,
  preferenceRowMessage,
  type PreferenceSetMessage,
} from './sync'
import { afterEach } from 'vitest'
import { DESKTOP_PREFERENCE_DEFAULTS, setPreferenceDefaults } from './registry'
import {
  applyPreset,
  PREFERENCE_PRESETS,
  preferencePreset,
  presetForSoftware,
  presetMatch,
} from './presets'

function memoryStorage(initial: Record<string, string> = {}) {
  const items = new Map(Object.entries(initial))
  return {
    items,
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => {
      items.set(key, value)
    },
  }
}

const clock = (start = 1000) => {
  let t = start
  return () => t++
}

const saved = (storage: ReturnType<typeof memoryStorage>) =>
  JSON.parse(storage.items.get(PREFERENCES_STORAGE_KEY) ?? 'null')

describe('registry', () => {
  it('gives every definition a valid default, a known page and a matching id', () => {
    const pages = new Set(PREFERENCE_PAGES.map((page) => page.id))
    for (const id of PREFERENCE_IDS) {
      const definition = PREFERENCE_DEFINITIONS[id]
      expect(definition.id).toBe(id)
      expect(pages.has(definition.page)).toBe(true)
      expect(definition.validate(definition.default)).toEqual(definition.default)
    }
  })

  it("keeps the PDF app's excluded pick groups known, once each, in menu order (PSO14)", () => {
    const validate = PREFERENCE_DEFINITIONS['selection.pdfExcludedGroups'].validate
    expect(validate(['links', 'nope', 'zones', 'links'])).toEqual(['zones', 'links'])
    expect(validate('zones')).toBeUndefined()
    // Not the builder's groups (PSO1).
    expect(validate(['gridlines'])).toEqual([])
  })

  it('knows linked rows, unknown ids and the rows of a page', () => {
    expect(isLinkedPreference(PREFERENCE_DEFINITIONS['selection.modifiers'])).toBe(true)
    expect(isLinkedPreference(PREFERENCE_DEFINITIONS['general.theme'])).toBe(false)
    expect(isLinkedPreference(PREFERENCE_DEFINITIONS['selection.selectLocked'])).toBe(false)
    expect(preferenceDefinition('nope')).toBeUndefined()
    expect(preferenceDefinition('toString')).toBeUndefined()
    expect(preferencesOfPage('selection').map((d) => d.id)).toEqual([
      'selection.modifiers',
      'selection.selectLocked',
      'selection.selectByFace',
      'selection.selectThrough',
      'selection.semiTransparent',
      'selection.excludedGroups',
      'selection.dragOnSelection',
      'selection.selectGroupMembers',
      'selection.pdfExcludedGroups',
      'selection.pdfSelectLocked',
      'selection.pdfDragOnSelection',
      'selection.pdfSelectGroupMembers',
      'selection.featureCandidates',
      'selection.featureChip',
      'doubleClick.sketch',
      'doubleClick.wall',
      'doubleClick.object',
      'doubleClick.group',
      'doubleClick.detailComponent',
      'doubleClick.sheetView',
      'navigation.wheel',
      'navigation.familyWheel',
    ])
  })
})

describe('resolution', () => {
  it('gives the default, then the saved value, then the device override', () => {
    const store = createPreferenceStore({ storage: memoryStorage(), now: clock() })
    expect(store.state('selection.selectByFace')).toMatchObject({ value: false, source: 'default' })
    store.set('selection.selectByFace', true)
    expect(store.state('selection.selectByFace')).toMatchObject({ value: true, source: 'value' })
    store.setOverride('selection.selectByFace', false)
    expect(store.state('selection.selectByFace')).toMatchObject({
      value: false,
      source: 'override',
      baseValue: true,
      overridden: true,
    })
    store.clearOverride('selection.selectByFace')
    expect(store.get('selection.selectByFace')).toBe(true)
  })

  it('falls back past invalid stored values', () => {
    const storage = memoryStorage({
      [PREFERENCES_STORAGE_KEY]: JSON.stringify({
        version: 1,
        values: { 'selection.modifiers': { value: 'nope', updatedAt: 1 } },
        overrides: { 'general.theme': { value: 7, updatedAt: 1 } },
        pending: [],
      }),
    })
    const store = createPreferenceStore({ storage })
    expect(store.state('selection.modifiers')).toMatchObject({ value: 'revit', source: 'default' })
    expect(store.state('general.theme')).toMatchObject({ value: 'light', source: 'default' })
  })

  it('keeps the same state object until something changes', () => {
    const store = createPreferenceStore({ storage: memoryStorage(), now: clock() })
    const first = store.state('general.theme')
    expect(store.state('general.theme')).toBe(first)
    store.set('general.theme', 'dark')
    expect(store.state('general.theme')).not.toBe(first)
  })

  it('treats writing the default as a reset, and resets delete the value', () => {
    const storage = memoryStorage()
    const store = createPreferenceStore({ storage, now: clock() })
    store.set('general.theme', 'dark')
    expect(saved(storage).values['general.theme'].value).toBe('dark')
    store.set('general.theme', 'light')
    expect(saved(storage).values['general.theme']).toBeUndefined()
    store.set('general.theme', 'dark')
    store.reset('general.theme')
    expect(store.state('general.theme').source).toBe('default')
    expect(saved(storage).values).toEqual({})
  })

  it('refuses invalid writes', () => {
    const store = createPreferenceStore({ storage: memoryStorage() })
    // @ts-expect-error the value is not a scheme
    expect(store.set('selection.modifiers', 'shift')).toBe(false)
    expect(store.get('selection.modifiers')).toBe('revit')
  })
})

describe('linked and split rows', () => {
  it('saves one value for both apps until split', () => {
    const store = createPreferenceStore({ storage: memoryStorage(), now: clock() })
    store.set('selection.modifiers', 'toggle', 'pdf')
    expect(store.get('selection.modifiers', 'builder')).toBe('toggle')
    expect(store.get('selection.modifiers', 'pdf')).toBe('toggle')
  })

  it('splits from the current value, writes per app and joins on the builder value', () => {
    const storage = memoryStorage()
    const store = createPreferenceStore({ storage, now: clock() })
    store.set('selection.modifiers', 'toggle')
    store.split('selection.modifiers')
    expect(store.state('selection.modifiers', 'pdf').split).toBe(true)
    store.set('selection.modifiers', 'revit', 'builder')
    expect(store.get('selection.modifiers', 'builder')).toBe('revit')
    expect(store.get('selection.modifiers', 'pdf')).toBe('toggle')
    expect(saved(storage).values['selection.modifiers'].perApp).toEqual({
      builder: 'revit',
      pdf: 'toggle',
    })
    store.join('selection.modifiers')
    // The builder's value is the default: joined, nothing is saved.
    expect(saved(storage).values['selection.modifiers']).toBeUndefined()
    expect(store.get('selection.modifiers', 'pdf')).toBe('revit')
    expect(store.state('selection.modifiers', 'pdf').split).toBe(false)
  })

  it('does not split rows of one app or of every app', () => {
    const store = createPreferenceStore({ storage: memoryStorage() })
    store.split('general.theme')
    store.split('selection.selectLocked')
    expect(store.state('general.theme').split).toBe(false)
    expect(store.state('selection.selectLocked').split).toBe(false)
  })

  it('overrides one app of a split row on this device', () => {
    const store = createPreferenceStore({ storage: memoryStorage(), now: clock() })
    store.split('selection.modifiers')
    store.setOverride('selection.modifiers', 'toggle', 'pdf')
    expect(store.get('selection.modifiers', 'pdf')).toBe('toggle')
    expect(store.state('selection.modifiers', 'builder')).toMatchObject({
      value: 'revit',
      source: 'value',
    })
    expect(store.overrides()).toEqual(['selection.modifiers'])
    store.clearOverrides()
    expect(store.overrides()).toEqual([])
  })
})

describe('the move from the old keys', () => {
  const legacy = {
    'auxx-lift-builder:theme': 'dark',
    'auxx-builder-toolbar-v1': JSON.stringify({ display: 'icons' }),
    'auxx-builder-lock-v1': JSON.stringify({ selectLocked: false }),
    'auxx-builder-selection-v1': JSON.stringify({ selectByFace: true, selectThrough: false }),
    'auxx-builder-snap-v1': '{"version":1}',
    'auxx-pdf-snap': '{"version":1,"master":false}',
    'auxx-pdf-linework-snap': JSON.stringify({
      version: 2,
      joinDashed: false,
      snapHatching: true,
      snapToAnnotation: 'never',
    }),
    'auxx-pdf-frame': JSON.stringify({ version: 8, units: 'in' }),
    'auxx-pdf-signature-preferences': JSON.stringify({ version: 1, dateFormat: 'iso' }),
    'auxx-pdf-author': '  Anna   Berg ',
    'auxx-pdf-drawing-tags': JSON.stringify([{ id: 'a', name: 'A', words: [] }]),
    'auxx-pdf-link-previews': 'off',
    'auxx-pdf-show-changes': 'off',
    'auxx-first-run-v1': JSON.stringify({ openLastAtStartup: true }),
  }

  it("takes Toolbar buttons from the ribbon's key before the builder's earlier one", () => {
    const both = memoryStorage({
      'auxx-ribbon': JSON.stringify({ version: 1, display: 'icons-text', apps: {} }),
      'auxx-builder-toolbar-v1': JSON.stringify({ display: 'icons' }),
    })
    expect(createPreferenceStore({ storage: both }).get('general.toolbarButtons')).toBe(
      'icons-text',
    )
    const ribbonWithout = memoryStorage({
      'auxx-ribbon': JSON.stringify({ version: 1, apps: {} }),
      'auxx-builder-toolbar-v1': JSON.stringify({ display: 'text' }),
    })
    expect(createPreferenceStore({ storage: ribbonWithout }).get('general.toolbarButtons')).toBe(
      'text',
    )
  })

  it('reads every old key once, only values that differ from the default', () => {
    const storage = memoryStorage(legacy)
    const store = createPreferenceStore({ storage, now: () => 5 })
    expect(store.get('general.theme')).toBe('dark')
    expect(store.get('general.toolbarButtons')).toBe('icons')
    expect(store.get('selection.selectLocked')).toBe(false)
    expect(store.get('selection.selectByFace')).toBe(true)
    expect(store.get('snapping.builderModes')).toBe('{"version":1}')
    expect(store.get('snapping.pdfModes')).toBe('{"version":1,"master":false}')
    expect(store.get('snapping.joinDashed')).toBe(false)
    expect(store.get('snapping.snapHatching')).toBe(true)
    expect(store.get('snapping.snapToAnnotation')).toBe('never')
    expect(store.get('units.pdfLengths')).toBe('in')
    expect(store.get('units.signatureDateFormat')).toBe('iso')
    expect(store.get('pdfMarkup.authorName')).toBe('Anna Berg')
    expect(store.get('pdfMarkup.drawingTags')).toEqual([{ id: 'a', name: 'A', words: [] }])
    expect(store.get('pdfMarkup.linkPreviews')).toBe(false)
    expect(store.get('pdfMarkup.showChanges')).toBe(false)
    expect(store.get('startup.openLast')).toBe(true)
    // `selectThrough: false` is the default: not moved.
    expect(saved(storage).values['selection.selectThrough']).toBeUndefined()
    expect(saved(storage).values['general.theme']).toEqual({ value: 'dark', updatedAt: 5 })
    // The old keys stay for one release.
    expect(storage.items.get('auxx-lift-builder:theme')).toBe('dark')
  })

  it('moves only once', () => {
    const storage = memoryStorage({ 'auxx-lift-builder:theme': 'dark' })
    const store = createPreferenceStore({ storage, now: clock() })
    store.reset('general.theme')
    expect(createPreferenceStore({ storage }).get('general.theme')).toBe('light')
  })

  it('turns Select guide lines off into an excluded Guide lines group (PSO10)', () => {
    const off = memoryStorage({
      'auxx-pdf-guide-lines': JSON.stringify({ version: 1, show: true, selectable: false }),
    })
    expect(createPreferenceStore({ storage: off }).get('selection.pdfExcludedGroups')).toEqual([
      'guide-lines',
    ])
    const on = memoryStorage({
      'auxx-pdf-guide-lines': JSON.stringify({ version: 1, show: true, selectable: true }),
    })
    expect(createPreferenceStore({ storage: on }).get('selection.pdfExcludedGroups')).toEqual([])
  })

  it('skips old values it cannot read', () => {
    const storage = memoryStorage({
      'auxx-builder-lock-v1': '{not json',
      'auxx-pdf-linework-snap': JSON.stringify({ version: 9, joinDashed: false }),
      'auxx-pdf-signature-preferences': JSON.stringify({ version: 2, dateFormat: 'iso' }),
    })
    const { stored, moved } = readStoredPreferences(storage)
    expect(moved).toBe(true)
    expect(stored.values).toEqual({})
  })
})

describe('storage failures', () => {
  const throwing = {
    getItem: () => {
      throw new Error('denied')
    },
    setItem: () => {
      throw new Error('quota')
    },
  }

  it('reads as empty and keeps writes in memory', () => {
    const store = createPreferenceStore({ storage: throwing })
    expect(store.get('general.theme')).toBe('light')
    expect(store.set('general.theme', 'dark')).toBe(true)
    expect(store.get('general.theme')).toBe('dark')
  })

  it('does not move old keys it cannot read', () => {
    expect(readStoredPreferences(throwing).moved).toBe(false)
  })

  it('reads an unreadable store as empty, without moving', () => {
    const storage = memoryStorage({
      [PREFERENCES_STORAGE_KEY]: '{oops',
      'auxx-lift-builder:theme': 'dark',
    })
    expect(createPreferenceStore({ storage }).get('general.theme')).toBe('light')
    expect(parseStoredPreferences('{"version":2}')).toBeNull()
  })
})

describe('other tabs', () => {
  it('reload reads another tab’s write and tells subscribers', () => {
    const storage = memoryStorage()
    const store = createPreferenceStore({ storage, now: clock() })
    const other = createPreferenceStore({ storage, now: clock(5000) })
    let calls = 0
    store.subscribe(() => calls++)
    other.set('general.theme', 'dark')
    store.reload()
    expect(store.get('general.theme')).toBe('dark')
    expect(calls).toBe(1)
  })
})

describe('sync', () => {
  it('queues writes only while signed in and sends them through the port (+8 cases)', () => {
    // queues writes only while signed in and sends them through the port
    {
      const storage = memoryStorage()
      const store = createPreferenceStore({ storage, now: clock() })
      const sent: PreferenceSetMessage[] = []
      store.attachSync({ send: (messages) => sent.push(...messages) })
      store.set('general.theme', 'dark')
      expect(sent).toEqual([])
      expect(store.snapshot().pending).toEqual([])
      store.setAccount('u1')
      store.set('selection.modifiers', 'toggle')
      expect(sent).toEqual([
        {
          type: 'preference.set',
          id: 'selection.modifiers',
          entry: { value: 'toggle' },
          updatedAt: expect.any(Number),
        },
      ])
      expect(saved(storage).pending).toEqual(['selection.modifiers'])
      expect(saved(storage).accountUserId).toBe('u1')
    }
    // sends offline writes, resets included, when a port attaches
    {
      const store = createPreferenceStore({ storage: memoryStorage(), now: clock() })
      store.setAccount('u1')
      store.set('general.theme', 'dark')
      store.set('selection.selectByFace', true)
      store.reset('general.theme')
      const sent: PreferenceSetMessage[] = []
      store.attachSync({ send: (messages) => sent.push(...messages) })
      expect(sent.map((m) => [m.id, m.entry])).toEqual([
        ['general.theme', null],
        ['selection.selectByFace', { value: true }],
      ])
    }
    // acknowledges unless written again since
    {
      const store = createPreferenceStore({ storage: memoryStorage(), now: clock() })
      store.setAccount('u1')
      store.set('general.theme', 'dark')
      const first = store.pendingMessages()[0]!
      store.set('general.toolbarButtons', 'text')
      store.acknowledge('general.theme', first.updatedAt - 1)
      expect(store.snapshot().pending).toContain('general.theme')
      store.acknowledge('general.theme', first.updatedAt)
      expect(store.snapshot().pending).toEqual(['general.toolbarButtons'])
    }
    // applies a received write only when newer, the newest winning per preference
    {
      const store = createPreferenceStore({ storage: memoryStorage(), now: () => 100 })
      store.setAccount('u1')
      store.set('general.theme', 'dark')
      const local = store.snapshot().values['general.theme']!.updatedAt
      expect(
        store.receive({
          type: 'preference.set',
          id: 'general.theme',
          entry: null,
          updatedAt: local - 1,
        }),
      ).toBe(false)
      expect(store.get('general.theme')).toBe('dark')
      expect(
        store.receive({
          type: 'preference.set',
          id: 'general.theme',
          entry: null,
          updatedAt: local + 1,
        }),
      ).toBe(true)
      expect(store.get('general.theme')).toBe('light')
      // The newer account write replaces the queued one.
      expect(store.snapshot().pending).toEqual([])
      expect(
        store.receive({
          type: 'preference.set',
          id: 'selection.modifiers',
          entry: { perApp: { builder: 'toggle', pdf: 'revit' } },
          updatedAt: 500,
        }),
      ).toBe(true)
      expect(store.get('selection.modifiers', 'builder')).toBe('toggle')
      expect(store.get('selection.modifiers', 'pdf')).toBe('revit')
      expect(store.newestUpdatedAt()).toBe(500)
    }
    // keeps the values and the unsent marks on sign-out, and drops them for another account
    {
      const store = createPreferenceStore({ storage: memoryStorage(), now: clock() })
      store.setAccount('u1')
      store.set('general.theme', 'dark')
      store.set('startup.openLast', true)
      store.reset('startup.openLast')
      const sent: PreferenceSetMessage[] = []
      store.setAccount(null)
      expect(store.get('general.theme')).toBe('dark')
      expect(store.accountUserId()).toBeUndefined()
      // Kept for the next sign-in's comparison (UP14), never sent while signed out.
      expect(store.snapshot().pending).toEqual(['general.theme', 'startup.openLast'])
      expect(store.snapshot().cleared).toHaveProperty(['startup.openLast'])
      store.attachSync({ send: (messages) => sent.push(...messages) })
      expect(sent).toEqual([])
      store.setAccount('u2')
      expect(store.snapshot().pending).toEqual([])
      expect(store.snapshot().cleared).toBeUndefined()
      expect(sent).toEqual([])
    }
    // applies the account’s every row on connect, dropping values reset elsewhere
    {
      const store = createPreferenceStore({ storage: memoryStorage(), now: () => 1_000 })
      store.setAccount('u1')
      store.receive({
        type: 'preference.set',
        id: 'general.theme',
        entry: { value: 'dark' },
        updatedAt: 10,
      })
      store.receive({
        type: 'preference.set',
        id: 'startup.openLast',
        entry: { value: true },
        updatedAt: 10,
      })
      store.acknowledge('general.theme', 10)
      store.set('selection.modifiers', 'toggle') // queued, not in the account yet
      store.applyAccountRows([
        { type: 'preference.set', id: 'startup.openLast', entry: { value: true }, updatedAt: 10 },
        {
          type: 'preference.set',
          id: 'selection.selectByFace',
          entry: { value: true },
          updatedAt: 20,
        },
        {
          type: 'preference.set',
          id: 'selection.modifiers',
          entry: { value: 'revit' },
          updatedAt: 5,
        },
      ])
      expect(store.get('general.theme')).toBe('light') // no row: reset on another device
      expect(store.get('startup.openLast')).toBe(true)
      expect(store.get('selection.selectByFace')).toBe(true)
      expect(store.get('selection.modifiers')).toBe('toggle') // this device's is newer
      expect(store.snapshot().pending).toEqual(['selection.modifiers'])
    }
    // adopts an account keeping this device’s values or the account’s
    {
      const rows: PreferenceSetMessage[] = [
        { type: 'preference.set', id: 'general.theme', entry: { value: 'dark' }, updatedAt: 5_000 },
        {
          type: 'preference.set',
          id: 'startup.openLast',
          entry: { value: true },
          updatedAt: 6_000,
        },
      ]
      const device = () => {
        const store = createPreferenceStore({ storage: memoryStorage(), now: () => 1_000 })
        store.set('general.theme', 'dark')
        store.set('selection.modifiers', 'toggle')
        store.setOverride('general.toolbarButtons', 'text')
        return store
      }
      const keeping = device()
      keeping.adoptAccount('u1', rows, 'device')
      expect(keeping.accountUserId()).toBe('u1')
      expect(keeping.get('selection.modifiers')).toBe('toggle')
      expect(keeping.get('startup.openLast')).toBe(false)
      expect(keeping.get('general.toolbarButtons')).toBe('text')
      const sent = keeping.pendingMessages()
      expect(sent.map((m) => [m.id, m.entry])).toEqual([
        ['selection.modifiers', { value: 'toggle' }],
        ['startup.openLast', null],
      ])
      // Later than the account's write, so the room keeps the reset.
      expect(sent.find((m) => m.id === 'startup.openLast')!.updatedAt).toBe(6_001)
      const using = device()
      using.adoptAccount('u1', rows, 'account')
      expect(using.get('selection.modifiers')).toBe('revit')
      expect(using.get('startup.openLast')).toBe(true)
      expect(using.get('general.toolbarButtons')).toBe('text') // the override stays (UP11)
      expect(using.snapshot().pending).toEqual([])
    }
    // lists the preferences that differ from the account
    {
      const store = createPreferenceStore({ storage: memoryStorage(), now: clock() })
      expect(hasDeviceChanges(store.snapshot())).toBe(false)
      store.set('general.theme', 'dark')
      store.set('selection.modifiers', 'toggle')
      expect(hasDeviceChanges(store.snapshot())).toBe(true)
      expect(
        preferenceDifferences(store.snapshot(), [
          { type: 'preference.set', id: 'general.theme', entry: { value: 'dark' }, updatedAt: 1 },
          { type: 'preference.set', id: 'startup.openLast', entry: { value: true }, updatedAt: 1 },
        ]),
      ).toEqual(['selection.modifiers', 'startup.openLast'])
    }
    // maps messages to D1 rows and back
    {
      const message: PreferenceSetMessage = {
        type: 'preference.set',
        id: 'general.theme',
        entry: { value: 'dark' },
        updatedAt: 9,
      }
      const row = preferenceRow('u1', message)
      expect(row).toEqual({
        user_id: 'u1',
        id: 'general.theme',
        value_json: '{"value":"dark"}',
        updated_at: 9,
      })
      expect(preferenceRowMessage(row!)).toEqual(message)
      expect(preferenceRow('u1', { ...message, entry: null })).toBeNull()
      expect(preferenceRowMessage({ ...row!, value_json: '[1]' })).toBeNull()
    }
  })
})

describe('desktop-defaults', () => {
  function memoryStorage() {
    const items = new Map<string, string>()
    return {
      items,
      getItem: (key: string) => items.get(key) ?? null,
      setItem: (key: string, value: string) => void items.set(key, value),
    }
  }

  describe('the desktop’s preference defaults (document-windows.md, DW-6)', () => {
    const webDefault = PREFERENCE_DEFINITIONS['startup.openLast'].default
    afterEach(() => setPreferenceDefaults({ 'startup.openLast': webDefault }))

    it('"Open the last document at startup" is off on the web and on in the desktop app', () => {
      expect(webDefault).toBe(false)
      expect(createPreferenceStore({ storage: memoryStorage() }).get('startup.openLast')).toBe(
        false,
      )
      setPreferenceDefaults(DESKTOP_PREFERENCE_DEFAULTS)
      const storage = memoryStorage()
      const store = createPreferenceStore({ storage })
      expect(store.get('startup.openLast')).toBe(true)
      // Turned off, the value is saved; turned on again, it is the default (a reset).
      store.set('startup.openLast', false)
      expect(store.get('startup.openLast')).toBe(false)
      store.set('startup.openLast', true)
      expect(store.state('startup.openLast').source).toBe('default')
    })
  })
})

describe('pin', () => {
  it('replaces the saved value on this page without writing it, until ended', () => {
    const storage = memoryStorage()
    const preferences = createPreferenceStore({ storage, now: clock() })
    preferences.set('general.theme', 'light')
    const before = saved(storage)
    const end = preferences.pin({ 'general.theme': 'dark' })
    expect(preferences.get('general.theme')).toBe('dark')
    preferences.reload()
    expect(preferences.get('general.theme')).toBe('dark')
    expect(saved(storage)).toEqual(before)
    end()
    expect(preferences.get('general.theme')).toBe('light')
  })
})

describe('presets', () => {
  const memoryStorage = () => {
    const items = new Map<string, string>()
    return {
      getItem: (key: string) => items.get(key) ?? null,
      setItem: (key: string, value: string) => void items.set(key, value),
    }
  }

  const store = () => createPreferenceStore({ storage: memoryStorage(), now: () => 1 })

  describe('preference presets (preferences.md, UP10, UP19)', () => {
    it('offers Auxx, Revit, then Bluebeam as the earlier toggle scheme (+7 cases)', () => {
      // offers Auxx, Revit, then Bluebeam as the earlier toggle scheme
      {
        expect(PREFERENCE_PRESETS.map((preset) => preset.id)).toEqual(['auxx', 'revit', 'bluebeam'])
        expect(PREFERENCE_PRESETS.map((preset) => preset.keyboard)).toEqual([
          'auxx',
          'revit',
          'bluebeam',
        ])
        expect(preferencePreset('revit').values['selection.modifiers']).toBe('revit')
        expect(preferencePreset('bluebeam').values['selection.modifiers']).toBe('toggle')
      }
      // matches Auxx with the defaults (KB8)
      {
        expect(presetMatch(store())).toEqual({ preset: preferencePreset('auxx'), custom: false })
      }
      // writes the keymap preset and clears the changed rows (KB8)
      {
        const preferences = store()
        preferences.set('keyboard.bindings', { rows: { 'builder:types': [{ chord: 'tt' }] } })
        expect(presetMatch(preferences)).toEqual({ preset: preferencePreset('auxx'), custom: true })
        applyPreset(preferencePreset('revit'), preferences)
        expect(preferences.get('keyboard.bindings')).toEqual({ preset: 'revit', rows: {} })
        expect(presetMatch(preferences)).toEqual({
          preset: preferencePreset('revit'),
          custom: false,
        })
        preferences.set('keyboard.bindings', { preset: 'revit', rows: { move: [{ chord: 'mo' }] } })
        expect(presetMatch(preferences)).toEqual({
          preset: preferencePreset('revit'),
          custom: true,
        })
        applyPreset(preferencePreset('auxx'), preferences)
        expect(preferences.state('keyboard.bindings').source).toBe('default')
      }
      // matches the preset applied, in both apps
      {
        const preferences = store()
        applyPreset(preferencePreset('bluebeam'), preferences)
        expect(preferences.get('selection.modifiers', 'builder')).toBe('toggle')
        expect(preferences.get('selection.modifiers', 'pdf')).toBe('toggle')
        expect(presetMatch(preferences)).toEqual({
          preset: preferencePreset('bluebeam'),
          custom: false,
        })
        applyPreset(preferencePreset('revit'), preferences)
        expect(preferences.state('selection.modifiers').source).toBe('default')
        expect(presetMatch(preferences).preset.id).toBe('revit')
      }
      // reads Custom based on the closest preset once a row differs
      {
        const preferences = store()
        applyPreset(preferencePreset('bluebeam'), preferences)
        preferences.split('selection.modifiers')
        preferences.set('selection.modifiers', 'revit', 'pdf')
        // One of two selection values each; the keymap is still Bluebeam's.
        expect(presetMatch(preferences)).toEqual({
          preset: preferencePreset('bluebeam'),
          custom: true,
        })
        applyPreset(preferencePreset('auxx'), preferences)
        preferences.split('selection.modifiers')
        preferences.set('selection.modifiers', 'toggle', 'pdf')
        // Auxx and Revit tie on the selection keys; the keymap and the order make it Auxx.
        expect(presetMatch(preferences)).toEqual({ preset: preferencePreset('auxx'), custom: true })
      }
      // joins a split row when a preset is chosen (Back to …)
      {
        const preferences = store()
        preferences.split('selection.modifiers')
        preferences.set('selection.modifiers', 'toggle', 'pdf')
        expect(presetMatch(preferences).custom).toBe(true)
        applyPreset(preferencePreset('revit'), preferences)
        expect(preferences.state('selection.modifiers').split).toBe(false)
        expect(preferences.get('selection.modifiers', 'pdf')).toBe('revit')
        expect(presetMatch(preferences).custom).toBe(false)
      }
      // leaves the page’s other rows alone
      {
        const preferences = store()
        preferences.set('selection.selectByFace', true)
        applyPreset(preferencePreset('bluebeam'), preferences)
        expect(preferences.get('selection.selectByFace')).toBe(true)
        expect(presetMatch(preferences).custom).toBe(false)
      }
      // picks a preset from the first-run answer, none for Other (UP13)
      {
        expect(presetForSoftware('revit')?.id).toBe('revit')
        expect(presetForSoftware('bluebeam')?.id).toBe('bluebeam')
        expect(presetForSoftware('other')).toBeUndefined()
      }
    })
  })
})
