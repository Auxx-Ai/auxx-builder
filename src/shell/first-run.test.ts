import { describe, expect, it } from 'vitest'
import {
  cloudReminderShows,
  createFirstRunStore,
  EMPTY_FIRST_RUN,
  FIRST_RUN_KEY,
  type FirstRunRequest,
  type FirstRunState,
  firstRunPages,
  onFirstRunRequest,
  parseFirstRun,
  requestFirstRun,
} from './first-run'
import { createPreferenceStore } from './preferences/store'

function memoryStorage(initial?: unknown) {
  const items = new Map<string, string>()
  if (initial !== undefined) items.set(FIRST_RUN_KEY, JSON.stringify(initial))
  return {
    items,
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, value),
  }
}

let clock = 0
const store = (initial?: unknown) => {
  const storage = memoryStorage(initial)
  return {
    storage,
    store: createFirstRunStore({
      storage,
      now: () => new Date(Date.UTC(2026, 9, 23, 12, 0, clock++)),
      watchOtherTabs: false,
    }),
  }
}

const saved = (storage: ReturnType<typeof memoryStorage>) =>
  JSON.parse(storage.items.get(FIRST_RUN_KEY) ?? 'null')

const state = (patch: Partial<FirstRunState> = {}): FirstRunState => ({
  ...EMPTY_FIRST_RUN,
  ...patch,
})

describe('parseFirstRun', () => {
  it('reads damaged values as empty and drops what does not fit', () => {
    expect(parseFirstRun(null)).toEqual(EMPTY_FIRST_RUN)
    expect(parseFirstRun('x')).toEqual(EMPTY_FIRST_RUN)
    expect(parseFirstRun(3)).toEqual(EMPTY_FIRST_RUN)
    expect(
      parseFirstRun({
        finishedAt: 5,
        skippedAt: '2026-10-23T00:00:00.000Z',
        mode: 'team',
        cloudReminderDismissedAt: {},
        openLastAtStartup: 'yes',
      }),
    ).toEqual(state({ skippedAt: '2026-10-23T00:00:00.000Z' }))
    expect(parseFirstRun({ finishedAt: 'f', mode: 'cloud', openLastAtStartup: true })).toEqual(
      state({ finishedAt: 'f', mode: 'cloud', openLastAtStartup: true }),
    )
  })
})

describe('first-run store', () => {
  it('starts empty, or from what is saved; a damaged value reads as empty (+7 cases)', () => {
    // starts empty, or from what is saved; a damaged value reads as empty
    {
      expect(store().store.current()).toEqual(EMPTY_FIRST_RUN)
      expect(store({ mode: 'device' }).store.current().mode).toBe('device')
      const storage = memoryStorage()
      storage.items.set(FIRST_RUN_KEY, '{not json')
      expect(createFirstRunStore({ storage, watchOtherTabs: false }).current()).toEqual(
        EMPTY_FIRST_RUN,
      )
    }
    // skip then finish clears the skip; a skip after finishing is ignored
    {
      const { store: s, storage } = store()
      let calls = 0
      s.subscribe(() => calls++)
      s.skip()
      expect(s.current().skippedAt).not.toBeNull()
      s.finish()
      expect(s.current().skippedAt).toBeNull()
      expect(s.current().finishedAt).not.toBeNull()
      const finished = s.current()
      s.skip()
      expect(s.current()).toBe(finished)
      expect(calls).toBe(2)
      expect(saved(storage)).toEqual(finished)
    }
    // sets the mode and Open the last document at startup, writing only changes
    {
      const { store: s, storage } = store()
      let calls = 0
      s.subscribe(() => calls++)
      s.setMode('cloud')
      s.setMode('cloud')
      s.setOpenLastAtStartup(false)
      s.setOpenLastAtStartup(true)
      s.setOpenLastAtStartup(true)
      expect(calls).toBe(2)
      expect(saved(storage)).toMatchObject({ mode: 'cloud' })
      expect(s.current().openLastAtStartup).toBe(true)
      s.setMode('device')
      expect(s.current().mode).toBe('device')
    }
    // keeps Open the last document at startup in the preference startup.openLast (UP6)
    {
      const storage = memoryStorage({ mode: 'device', openLastAtStartup: true })
      const preferences = createPreferenceStore({ storage })
      // The move read the old field once; it stays as it was for one release.
      expect(preferences.get('startup.openLast')).toBe(true)
      const s = createFirstRunStore({ storage, preferences, watchOtherTabs: false })
      expect(s.current().openLastAtStartup).toBe(true)
      let calls = 0
      s.subscribe(() => calls++)
      s.setOpenLastAtStartup(false)
      expect(preferences.get('startup.openLast')).toBe(false)
      expect(s.current().openLastAtStartup).toBe(false)
      expect(saved(storage).openLastAtStartup).toBe(true)
      // A change of the preference elsewhere (Preferences › Saving & startup) reaches the state.
      preferences.set('startup.openLast', true)
      expect(s.current().openLastAtStartup).toBe(true)
      expect(calls).toBe(2)
    }
    // saves the first-run question’s answer and applies its preset (UP13)
    {
      const storage = memoryStorage()
      const preferences = createPreferenceStore({ storage })
      const s = createFirstRunStore({ storage, preferences, watchOtherTabs: false })
      s.setSoftware('bluebeam')
      expect(s.current().software).toBe('bluebeam')
      expect(saved(storage).software).toBe('bluebeam')
      expect(preferences.get('selection.modifiers', 'builder')).toBe('toggle')
      expect(preferences.get('selection.modifiers', 'pdf')).toBe('toggle')
      // Other keeps what there is; Revit, asked again, goes back to it.
      s.setSoftware('other')
      expect(preferences.get('selection.modifiers', 'pdf')).toBe('toggle')
      s.setSoftware('revit')
      expect(preferences.get('selection.modifiers', 'pdf')).toBe('revit')
      expect(parseFirstRun({ software: 'autocad' }).software).toBeNull()
    }
    // dismisses the cloud reminder once
    {
      const { store: s } = store()
      s.dismissCloudReminder()
      const first = s.current().cloudReminderDismissedAt
      expect(first).not.toBeNull()
      s.dismissCloudReminder()
      expect(s.current().cloudReminderDismissedAt).toBe(first)
    }
    // persists: a new store on the same storage reads the same state
    {
      const { store: s, storage } = store()
      s.setMode('device')
      s.finish()
      s.dismissCloudReminder()
      s.setOpenLastAtStartup(true)
      const again = createFirstRunStore({ storage, watchOtherTabs: false })
      expect(again.current()).toEqual(s.current())
    }
    // stops calling a listener after its unsubscribe; each change is a new object
    {
      const { store: s } = store()
      let calls = 0
      const stop = s.subscribe(() => calls++)
      const before = s.current()
      s.setMode('device')
      expect(s.current()).not.toBe(before)
      stop()
      s.setMode('cloud')
      expect(calls).toBe(1)
    }
  })
})

describe('first-run rules', () => {
  it('walks the pages for the mode (H12), the software question first (UP13)', () => {
    expect(firstRunPages(false, null)).toEqual(['software', 'start'])
    expect(firstRunPages(false, 'cloud')).toEqual(['software', 'start'])
    expect(firstRunPages(true, null)).toEqual(['software', 'mode', 'start'])
    expect(firstRunPages(true, 'device')).toEqual(['software', 'mode', 'start'])
    expect(firstRunPages(true, 'cloud')).toEqual(['software', 'mode', 'account', 'start'])
    // A phone has no selection keys to choose.
    expect(firstRunPages(false, null, true)).toEqual(['start'])
    expect(firstRunPages(true, 'cloud', true)).toEqual(['mode', 'account', 'start'])
  })

  it('shows the cloud reminder only signed out, not dismissed and not working with the team (H14)', () => {
    expect(cloudReminderShows(EMPTY_FIRST_RUN, 'signed-out')).toBe(true)
    expect(cloudReminderShows(state({ mode: 'device' }), 'signed-out')).toBe(true)
    for (const cloud of ['off', 'checking', 'signed-in', 'unreachable'] as const)
      expect(cloudReminderShows(EMPTY_FIRST_RUN, cloud)).toBe(false)
    expect(cloudReminderShows(state({ cloudReminderDismissedAt: 'd' }), 'signed-out')).toBe(false)
    expect(cloudReminderShows(state({ mode: 'cloud' }), 'signed-out')).toBe(false)
  })
})

describe('first-run requests', () => {
  it('keeps a request made before any host listens and gives it to the first one once', () => {
    requestFirstRun({ page: 'account' })
    const first: FirstRunRequest[] = []
    const stopFirst = onFirstRunRequest((request) => first.push(request))
    expect(first).toEqual([{ page: 'account' }])
    const second: FirstRunRequest[] = []
    const stopSecond = onFirstRunRequest((request) => second.push(request))
    expect(second).toEqual([])

    // While hosts listen, requests go to every listener and are not kept.
    requestFirstRun()
    expect(first).toEqual([{ page: 'account' }, {}])
    expect(second).toEqual([{}])
    stopFirst()
    stopSecond()
    const late: FirstRunRequest[] = []
    const stopLate = onFirstRunRequest((request) => late.push(request))
    expect(late).toEqual([])
    stopLate()
  })
})
