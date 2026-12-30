import { describe, expect, it } from 'vitest'
import { createPreferenceStore } from '../../shell/preferences'
import { PDF_TAKEOFF_PREFERENCE_KEY, restoreTakeoffPreference } from './preferences'

/**
 * The hidden quantity columns are the preference `pdfMarkup.takeoffHiddenQuantities`, moved once
 * from `auxx-pdf-takeoff`. Read through a store on its own storage, so the file needs no browser
 * globals (and no worker of its own).
 */
describe('the Conditions panel’s hidden columns', () => {
  it('reads the old key once and writes the preference only', () => {
    const items = new Map<string, string>([
      [PDF_TAKEOFF_PREFERENCE_KEY, JSON.stringify({ version: 1, hiddenQuantities: [3] })],
    ])
    const storage = {
      getItem: (key: string) => items.get(key) ?? null,
      setItem: (key: string, value: string) => void items.set(key, value),
      removeItem: (key: string) => void items.delete(key),
    }
    const store = createPreferenceStore({ storage })
    const id = 'pdfMarkup.takeoffHiddenQuantities'
    expect(store.get(id, 'pdf')).toEqual([3])
    const next = restoreTakeoffPreference({ version: 1, hiddenQuantities: [3, 2, 2] })
    store.set(id, next.hiddenQuantities, 'pdf')
    expect(store.get(id, 'pdf')).toEqual([2, 3])
    expect(JSON.parse(items.get(PDF_TAKEOFF_PREFERENCE_KEY)!)).toEqual({
      version: 1,
      hiddenQuantities: [3],
    })
    const saved = JSON.parse(items.get('auxx-preferences-v1')!)
    expect(saved.values[id].value).toEqual([2, 3])
  })
})

/** pdf-takeoff-follow-selection.md, FS2: on by default, with no version step. */
describe('the Conditions panel’s Follow selection', () => {
  const id = 'pdfMarkup.takeoffFollowSelection'
  const memoryStorage = () => {
    const items = new Map<string, string>()
    return {
      getItem: (key: string) => items.get(key) ?? null,
      setItem: (key: string, value: string) => void items.set(key, value),
      removeItem: (key: string) => void items.delete(key),
    }
  }

  it('is on by default', () => {
    expect(createPreferenceStore({ storage: memoryStorage() }).get(id, 'pdf')).toBe(true)
    expect(restoreTakeoffPreference(null).followSelection).toBe(true)
  })

  it('reads as on from a value saved before the field', () => {
    const storage = memoryStorage()
    createPreferenceStore({ storage }).set('pdfMarkup.takeoffHiddenQuantities', [3], 'pdf')
    const reopened = createPreferenceStore({ storage })
    expect(reopened.get('pdfMarkup.takeoffHiddenQuantities', 'pdf')).toEqual([3])
    expect(reopened.get(id, 'pdf')).toBe(true)
    const restored = restoreTakeoffPreference({ version: 1, hiddenQuantities: [3] })
    expect(restored).toEqual({ version: 1, hiddenQuantities: [3], followSelection: true })
  })

  it('keeps a saved false', () => {
    const storage = memoryStorage()
    const restored = restoreTakeoffPreference({
      version: 1,
      hiddenQuantities: [],
      followSelection: false,
    })
    expect(restored.followSelection).toBe(false)
    createPreferenceStore({ storage }).set(id, restored.followSelection, 'pdf')
    expect(createPreferenceStore({ storage }).get(id, 'pdf')).toBe(false)
  })

  it('drops a stored value that is not a boolean', () => {
    const restored = restoreTakeoffPreference({ version: 1, followSelection: 'no' })
    expect(restored.followSelection).toBe(true)
  })
})
