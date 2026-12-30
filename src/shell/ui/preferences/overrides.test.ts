import { describe, expect, it } from 'vitest'
import { createPreferenceStore } from '../../preferences'
import {
  deviceOverrideAction,
  hasPreferenceOverride,
  overriddenPreferenceIds,
  overridesPageLabel,
  startPreferenceOverride,
  writePreferenceRow,
} from './overrides'

function memoryStorage(): Storage {
  const data = new Map<string, string>()
  return {
    get length() {
      return data.size
    },
    clear: () => data.clear(),
    getItem: (key) => data.get(key) ?? null,
    key: (index) => [...data.keys()][index] ?? null,
    removeItem: (key) => void data.delete(key),
    setItem: (key, value) => void data.set(key, value),
  }
}

const clock = () => {
  let t = 1000
  return () => t++
}
const store = () => createPreferenceStore({ storage: memoryStorage(), now: clock() })

describe('device overrides (UP11)', () => {
  it('starts an override from the value in use, so nothing changes until the control does', () => {
    const preferences = store()
    preferences.setAccount('user-1')
    preferences.set('selection.modifiers', 'toggle')
    startPreferenceOverride(preferences, 'selection.modifiers')
    expect(hasPreferenceOverride(preferences, 'selection.modifiers')).toBe(true)
    expect(preferences.state('selection.modifiers')).toMatchObject({
      value: 'toggle',
      baseValue: 'toggle',
      overridden: true,
    })
  })

  it('writes the override while the row has one, the saved value otherwise', () => {
    const preferences = store()
    preferences.setAccount('user-1')
    writePreferenceRow(preferences, 'selection.selectByFace', true)
    expect(preferences.snapshot().values['selection.selectByFace']).toBeDefined()
    startPreferenceOverride(preferences, 'selection.selectByFace')
    writePreferenceRow(preferences, 'selection.selectByFace', false)
    expect(preferences.state('selection.selectByFace')).toMatchObject({
      value: false,
      baseValue: true,
      source: 'override',
    })
    // The account's value is untouched and nothing new is queued for it.
    expect(preferences.pendingMessages().map((message) => message.id)).toEqual([
      'selection.selectByFace',
    ])
    expect(preferences.pendingMessages()[0]?.entry).toEqual({ value: true })
  })

  it('gives a split row one override per app', () => {
    const preferences = store()
    preferences.setAccount('user-1')
    preferences.split('selection.modifiers')
    preferences.set('selection.modifiers', 'toggle', 'pdf')
    startPreferenceOverride(preferences, 'selection.modifiers')
    writePreferenceRow(preferences, 'selection.modifiers', 'toggle', 'builder')
    expect(preferences.get('selection.modifiers', 'builder')).toBe('toggle')
    expect(preferences.get('selection.modifiers', 'pdf')).toBe('toggle')
    expect(preferences.state('selection.modifiers', 'builder').baseValue).toBe('revit')
  })

  it('offers an override signed in, none signed out, and clearing while there is one', () => {
    const preferences = store()
    expect(deviceOverrideAction(preferences, 'general.theme', false)).toBeNull()
    expect(deviceOverrideAction(preferences, 'general.theme', true)).toBe('start')
    preferences.setOverride('general.theme', 'dark')
    expect(deviceOverrideAction(preferences, 'general.theme', true)).toBe('clear')
    expect(deviceOverrideAction(preferences, 'general.theme', false)).toBe('clear')
  })

  it('lists shown overridden rows in registry order and counts them', () => {
    const preferences = store()
    expect(overriddenPreferenceIds(preferences)).toEqual([])
    expect(overridesPageLabel(0)).toBe('Overrides')
    preferences.setOverride('startup.openLast', true)
    preferences.setOverride('general.theme', 'dark')
    preferences.setOverride('pdfMarkup.takeoffHiddenQuantities', [])
    expect(overriddenPreferenceIds(preferences)).toEqual(['general.theme', 'startup.openLast'])
    expect(overridesPageLabel(2)).toBe('Overrides (2)')
    preferences.clearOverrides()
    expect(overriddenPreferenceIds(preferences)).toEqual([])
  })
})
